import { describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { createDatabase } from './db/index.js';
import { accounts, cashBookSettings, cashTransactions, households, payments } from './db/schema.js';
import { eq } from 'drizzle-orm';
import { cashLedgerTransactionColumns, cashTransactionMetaColumns, confirmCashOpening, jakartaDateString, listCashTransactions } from './cash-book.js';
import { bookMonth } from '../shared/domain.js';
import { cashBookPeriod } from '../shared/cash-ledger.js';

function makeApp() {
  const database = createDatabase(':memory:');
  return { app: createApp({ db: database.db }), ...database };
}

function extractSessionCookie(response: Response): string {
  return (response.headers.get('set-cookie') ?? '').split(';')[0];
}

async function makeAuthedApp() {
  const fixture = makeApp();
  const setup = await fixture.app.request('/api/auth/setup', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ passphrase: 'passphrase-rt-1' })
  });
  return { ...fixture, cookie: extractSessionCookie(setup) };
}

async function confirmOpening(app: ReturnType<typeof createApp>, cookie: string, month = '2026-01') {
  return app.request('/api/cash-opening/confirm', {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ month, balances: { bca: 1_000_000_000, cash: 5_000_000 } })
  });
}

async function createTransaction(app: ReturnType<typeof createApp>, cookie: string, overrides: Record<string, unknown> = {}) {
  return app.request('/api/cash-transactions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({
      txDate: '2026-01-05',
      kind: 'expense',
      accountId: 'bca',
      categoryId: 1,
      description: 'Token listrik fiktif',
      amountSen: 25_000_000,
      period: '2026-01',
      idempotencyKey: 'tx-test-1',
      ...overrides
    })
  });
}

function jakartaToday(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date());
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

describe('cash opening API', () => {
  it('memulai unconfigured meskipun akun seed ada, lalu confirm atomik dan mengunci ulang', async () => {
    const { app, db, close, cookie } = await makeAuthedApp();

    const initial = await app.request('/api/cash-opening', { headers: { cookie } });
    expect(initial.status).toBe(200);
    expect(await initial.json()).toEqual({
      status: 'unconfigured',
      month: null,
      balances: [
        { accountId: 'bca', openingBalanceSen: 0 },
        { accountId: 'cash', openingBalanceSen: 0 }
      ],
      confirmedAt: null
    });

    const confirm = await confirmOpening(app, cookie);
    expect(confirm.status).toBe(201);
    const confirmed = await confirm.json();
    expect(confirmed).toMatchObject({
      status: 'confirmed',
      month: '2026-01',
      balances: [
        { accountId: 'bca', openingBalanceSen: 1_000_000_000 },
        { accountId: 'cash', openingBalanceSen: 5_000_000 }
      ]
    });
    expect(typeof confirmed.confirmedAt).toBe('string');

    const repeat = await confirmOpening(app, cookie, '2026-02');
    expect(repeat.status).toBe(409);
    expect(await repeat.json()).toEqual({ error: 'CASH_OPENING_LOCKED' });

    const accountRows = db.select().from((await import('./db/schema.js')).accounts).all();
    expect(accountRows.find((row) => row.id === 'bca')?.openingBalanceSen).toBe(1_000_000_000);
    expect(accountRows.find((row) => row.id === 'cash')?.openingBalanceSen).toBe(5_000_000);
    close();
  });

  it('konfirmasi bersaing hanya satu berhasil dan kegagalan transaksi tidak mengubah akun pertama', async () => {
    const { app, close, cookie } = await makeAuthedApp();

    const concurrent = await Promise.all([
      confirmOpening(app, cookie),
      confirmOpening(app, cookie)
    ]);
    expect(concurrent.map((response) => response.status).sort()).toEqual([201, 409]);
    close();

    const second = makeApp();
    const setup = await second.app.request('/api/auth/setup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ passphrase: 'passphrase-rt-1' })
    });
    expect(setup.status).toBe(200);
    second.db.delete(accounts).where(eq(accounts.id, 'cash')).run();
    expect(() => confirmCashOpening(second.db, {
      month: '2026-01',
      balances: { bca: 111, cash: 222 }
    }, 1)).toThrow('Akun cash tidak ditemukan.');
    expect(second.db.select().from(accounts).where(eq(accounts.id, 'bca')).get()?.openingBalanceSen).toBe(0);
    expect(second.db.select().from(cashBookSettings).where(eq(cashBookSettings.id, 'singleton')).get()?.confirmedAt).toBeNull();
    second.close();
  });

  it('menandai state before_opening tanpa angka laporan untuk bulan sebelum pembukuan', async () => {
    const { app, close, cookie } = await makeAuthedApp();
    await confirmOpening(app, cookie);
    const response = await app.request('/api/cash-book?month=2025-12', { headers: { cookie } });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      status: 'before_opening',
      month: '2025-12',
      openingMonth: '2026-01',
      message: 'Pembukuan kas dimulai 2026-01'
    });
    close();
  });

  it('menolak confirm tidak lengkap atau nominal bukan safe integer', async () => {
    const { app, close, cookie } = await makeAuthedApp();
    const missing = await app.request('/api/cash-opening/confirm', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ month: '2026-01', balances: { bca: 100 } })
    });
    expect(missing.status).toBe(400);

    const unsafe = await app.request('/api/cash-opening/confirm', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ month: '2026-01', balances: { bca: Number.MAX_SAFE_INTEGER + 1, cash: 0 } })
    });
    expect(unsafe.status).toBe(400);
    close();
  });

  it('menolak penulisan kas sebelum opening dikonfirmasi dan PUT akun tidak dapat mengubah saldo awal', async () => {
    const { app, close, cookie } = await makeAuthedApp();
    const write = await createTransaction(app, cookie);
    expect(write.status).toBe(409);
    expect(await write.json()).toEqual({ error: 'CASH_OPENING_REQUIRED' });

    const updateBefore = await app.request('/api/accounts/bca', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ openingBalanceSen: 123_000 })
    });
    expect(updateBefore.status).toBe(409);
    expect(await updateBefore.json()).toEqual({ error: 'CASH_OPENING_LOCKED' });

    await confirmOpening(app, cookie);
    const updateAfter = await app.request('/api/accounts/bca', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ openingBalanceSen: 123_000 })
    });
    expect(updateAfter.status).toBe(409);
    expect(await updateAfter.json()).toEqual({ error: 'CASH_OPENING_LOCKED' });

    const rename = await app.request('/api/accounts/bca', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ name: 'Nama internal diubah' })
    });
    expect(rename.status).toBe(200);
    const accounts = await app.request('/api/accounts', { headers: { cookie } });
    expect((await accounts.json()).find((row: { id: string }) => row.id === 'bca').name).toBe('Rekening BCA');
    close();
  });
});

describe('cash transaction API', () => {
  it('membuat expense, membaca daftar tanpa BLOB, dan retry idempotency tidak menggandakan', async () => {
    const { app, close, cookie } = await makeAuthedApp();
    await confirmOpening(app, cookie);

    const created = await createTransaction(app, cookie);
    expect(created.status).toBe(201);
    const body = await created.json();
    expect(body).toMatchObject({
      txDate: '2026-01-05',
      kind: 'expense',
      accountId: 'bca',
      categoryId: 1,
      amountSen: 25_000_000,
      entryKind: 'normal',
      hasReceipt: false
    });
    expect(body).not.toHaveProperty('receiptImage');
    expect(body).not.toHaveProperty('receipt_image');

    const retry = await createTransaction(app, cookie);
    expect(retry.status).toBe(200);
    expect((await retry.json()).id).toBe(body.id);

    const list = await app.request('/api/cash-transactions?month=2026-01', { headers: { cookie } });
    expect(list.status).toBe(200);
    const rows = await list.json();
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(body.id);
    expect(rows[0]).not.toHaveProperty('receiptImage');
    expect(rows[0]).not.toHaveProperty('receipt_image');
    close();
  });

  it('request idempoten yang berjalan bersamaan tidak menduplikasi transaksi', async () => {
    const { app, db, close, cookie } = await makeAuthedApp();
    await confirmOpening(app, cookie);

    const responses = await Promise.all([
      createTransaction(app, cookie, { idempotencyKey: 'same-key' }),
      createTransaction(app, cookie, { idempotencyKey: 'same-key' })
    ]);
    expect(responses.map((response) => response.status).sort()).toEqual([200, 201]);
    const bodies = await Promise.all(responses.map((response) => response.json()));
    expect(new Set(bodies.map((body) => body.id)).size).toBe(1);
    expect(db.select().from(cashTransactions).all()).toHaveLength(1);
    close();
  });

  it('menolak tanggal sebelum titik awal dan period yang tidak sama dengan bookMonth(txDate)', async () => {
    const { app, close, cookie } = await makeAuthedApp();
    await confirmOpening(app, cookie);

    const before = await createTransaction(app, cookie, { txDate: '2025-12-24', period: '2025-12', idempotencyKey: 'before' });
    expect(before.status).toBe(422);
    expect(await before.json()).toEqual({ error: 'BEFORE_CASH_OPENING' });

    const mismatch = await createTransaction(app, cookie, { txDate: '2026-01-28', period: '2026-01', idempotencyKey: 'mismatch' });
    expect(mismatch.status).toBe(422);
    expect(await mismatch.json()).toEqual({ error: 'CASH_TX_PERIOD_MISMATCH' });

    const february = await createTransaction(app, cookie, { txDate: '2026-01-28', period: '2026-02', idempotencyKey: 'feb' });
    expect(february.status).toBe(201);

    for (const amountSen of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      const invalid = await createTransaction(app, cookie, { amountSen, idempotencyKey: `amount-${amountSen}` });
      expect(invalid.status).toBe(400);
    }
    close();
  });

  it('memakai nominal aktual payments dan mengabaikan payments sebelum titik awal kas', async () => {
    const { app, db, close, cookie } = await makeAuthedApp();
    const household = db.insert(households).values({
      houseNumber: 6,
      houseLetter: 'A',
      label: '6A',
      uniqueCode: 61,
      headName: 'Kepala Fiktif',
      waPhone: null,
      billingStartMonth: '2025-01',
      openingArrearsMonths: 0,
      createdAt: new Date().toISOString()
    }).returning().get();
    for (const [paidOn, amountSen, key] of [
      ['2025-12-24', 999_999, 'before-opening-payment'],
      ['2026-01-05', 20_006_100, 'actual-payment']
    ] as const) {
      db.insert(payments).values({
        householdId: household.id,
        paidOn,
        monthsCount: 1,
        amountSen,
        method: 'transfer',
        accountId: 'bca',
        entryKind: 'normal',
        reversesPaymentId: null,
        idempotencyKey: key,
        recordedBy: 1,
        createdAt: new Date().toISOString()
      }).run();
    }
    await confirmOpening(app, cookie);

    const ledger = await app.request('/api/cash-book?month=2026-01', { headers: { cookie } });
    const body = await ledger.json();
    expect(body.totalIncomeSen).toBe(20_006_100);
    expect(body.accounts.find((row: { accountId: string }) => row.accountId === 'bca')).toMatchObject({
      openingBalanceSen: 1_000_000_000,
      incomeSen: 20_006_100,
      closingBalanceSen: 1_020_006_100
    });
    close();
  });

  it('memvalidasi transfer dua akun berbeda dan mempengaruhi saldo tanpa total masuk/keluar', async () => {
    const { app, close, cookie } = await makeAuthedApp();
    await confirmOpening(app, cookie);

    const sameAccount = await createTransaction(app, cookie, {
      kind: 'transfer', categoryId: null, transferToAccountId: 'bca', idempotencyKey: 'same'
    });
    expect(sameAccount.status).toBe(400);

    const whitespaceSameAccount = await createTransaction(app, cookie, {
      kind: 'transfer', accountId: 'bca ', categoryId: null, transferToAccountId: 'bca', idempotencyKey: 'whitespace-same'
    });
    expect(whitespaceSameAccount.status).toBe(400);

    const missingDestination = await createTransaction(app, cookie, {
      kind: 'transfer', categoryId: null, transferToAccountId: 'akun-tidak-ada', idempotencyKey: 'missing-destination'
    });
    expect(missingDestination.status).toBe(400);

    const transfer = await createTransaction(app, cookie, {
      kind: 'transfer', categoryId: null, transferToAccountId: 'cash', amountSen: 50_000_000, idempotencyKey: 'transfer'
    });
    expect(transfer.status).toBe(201);

    const ledger = await app.request('/api/cash-book?month=2026-01', { headers: { cookie } });
    expect(ledger.status).toBe(200);
    const body = await ledger.json();
    expect(body).toMatchObject({
      status: 'confirmed',
      month: '2026-01',
      startDate: '2025-12-25',
      endDate: '2026-01-24',
      totalIncomeSen: 0,
      totalExpenseSen: 0
    });
    expect(body.accounts.find((row: { accountId: string }) => row.accountId === 'bca')).toMatchObject({
      openingBalanceSen: 1_000_000_000,
      transferOutSen: 50_000_000,
      closingBalanceSen: 950_000_000
    });
    expect(body.accounts.find((row: { accountId: string }) => row.accountId === 'cash')).toMatchObject({
      openingBalanceSen: 5_000_000,
      transferInSen: 50_000_000,
      closingBalanceSen: 55_000_000
    });
    close();
  });

  it('membuat reversal bertanggal hari koreksi Asia/Jakarta dan replay tidak menggandakan', async () => {
    const { app, db, close, cookie } = await makeAuthedApp();
    await confirmOpening(app, cookie, '2025-12');
    const original = await createTransaction(app, cookie, {
      txDate: '2025-12-10', period: '2025-12', amountSen: 40_000, idempotencyKey: 'original'
    });
    expect(original.status).toBe(201);
    const originalBody = await original.json();

    const reverse = await app.request(`/api/cash-transactions/${originalBody.id}/reverse`, {
      method: 'POST',
      headers: { cookie }
    });
    expect(reverse.status).toBe(201);
    const reversalBody = await reverse.json();
    expect(reversalBody).toMatchObject({
      txDate: jakartaToday(),
      amountSen: -40_000,
      entryKind: 'reversal',
      reversesTxId: originalBody.id
    });

    const replay = await app.request(`/api/cash-transactions/${originalBody.id}/reverse`, {
      method: 'POST',
      headers: { cookie }
    });
    expect([200, 409]).toContain(replay.status);
    const rows = db.select().from(cashTransactions).all();
    expect(rows.filter((row) => row.reversesTxId === originalBody.id)).toHaveLength(1);

    const originalRows = rows.filter((row) => row.id === originalBody.id);
    expect(originalRows[0].txDate).toBe('2025-12-10');
    close();
  });

  it('menolak pemakaian penanda Koreksi saldo tanpa flag koreksi khusus', async () => {
    const { app, close, cookie } = await makeAuthedApp();
    const today = jakartaToday();
    const period = bookMonth(today);
    await confirmOpening(app, cookie, period);

    const categoriesResponse = await app.request('/api/expense-categories', { headers: { cookie } });
    const categories = await categoriesResponse.json() as Array<{ id: number; name: string }>;
    const correctionCategory = categories.find((category) => category.name === 'Koreksi saldo');
    expect(correctionCategory).toBeDefined();

    const expense = await createTransaction(app, cookie, {
      txDate: today,
      period,
      kind: 'expense',
      categoryId: correctionCategory?.id,
      description: 'Penyesuaian kas fiktif',
      idempotencyKey: 'direct-expense-correction'
    });
    expect(expense.status).toBe(422);
    expect(await expense.json()).toEqual({ error: 'Penanda Koreksi saldo hanya boleh dibuat lewat alur Koreksi saldo.' });

    const income = await createTransaction(app, cookie, {
      txDate: today,
      period,
      kind: 'other_income',
      categoryId: null,
      description: 'Koreksi saldo titipan fiktif',
      idempotencyKey: 'direct-income-correction'
    });
    expect(income.status).toBe(422);
    expect(await income.json()).toEqual({ error: 'Penanda Koreksi saldo hanya boleh dibuat lewat alur Koreksi saldo.' });
    close();
  });

  it('menolak koreksi saldo bertanggal bukan hari ini dan menerima koreksi sah ber-flag', async () => {
    const { app, close, cookie } = await makeAuthedApp();
    const today = jakartaToday();
    const period = bookMonth(today);
    await confirmOpening(app, cookie, period);
    const bounds = cashBookPeriod(period, { billingOpenDay: 25, bookCutoffDay: 24 });
    const otherDate = bounds.startDate === today ? bounds.endDate : bounds.startDate;
    expect(otherDate).not.toBe(today);

    const wrongDate = await createTransaction(app, cookie, {
      txDate: otherDate,
      period,
      kind: 'other_income',
      categoryId: null,
      description: 'Koreksi saldo — selisih fiktif',
      isBalanceCorrection: true,
      idempotencyKey: 'wrong-date-correction'
    });
    expect(wrongDate.status).toBe(422);
    expect(await wrongDate.json()).toEqual({ error: 'Koreksi saldo harus bertanggal hari ini.' });

    const valid = await createTransaction(app, cookie, {
      txDate: today,
      period,
      kind: 'other_income',
      categoryId: null,
      description: 'Koreksi saldo — selisih fiktif',
      isBalanceCorrection: true,
      idempotencyKey: 'valid-correction'
    });
    expect(valid.status).toBe(201);
    close();
  });

  it('menolak reversal atas reversal', async () => {
    const { app, close, cookie } = await makeAuthedApp();
    await confirmOpening(app, cookie, '2025-12');
    const originalResponse = await createTransaction(app, cookie, {
      txDate: '2025-12-10', period: '2025-12', amountSen: 40_000, idempotencyKey: 'original-reversal'
    });
    const original = await originalResponse.json();
    const reversalResponse = await app.request(`/api/cash-transactions/${original.id}/reverse`, { method: 'POST', headers: { cookie } });
    const reversal = await reversalResponse.json();

    const invalid = await app.request(`/api/cash-transactions/${reversal.id}/reverse`, { method: 'POST', headers: { cookie } });
    expect(invalid.status).toBe(400);
    close();
  });
});

describe('timezone server kas', () => {
  it('memakai tanggal Asia/Jakarta untuk hari koreksi', () => {
    expect(jakartaDateString(new Date('2026-01-01T16:59:59.000Z'))).toBe('2026-01-01');
    expect(jakartaDateString(new Date('2026-01-01T17:00:00.000Z'))).toBe('2026-01-02');
    expect(jakartaDateString(new Date('2026-12-31T17:00:00.000Z'))).toBe('2027-01-01');
  });
});

describe('expense category dan receipt API', () => {
  it('menyediakan kategori seed dan menambah kategori unik', async () => {
    const { app, close, cookie } = await makeAuthedApp();
    const list = await app.request('/api/expense-categories', { headers: { cookie } });
    expect(list.status).toBe(200);
    expect((await list.json()).map((row: { name: string }) => row.name)).toEqual([
      'Token listrik', 'Gaji security', 'Kebersihan lingkungan', 'Lain-lain', 'Koreksi saldo'
    ]);

    const created = await app.request('/api/expense-categories', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ name: 'Perawatan taman fiktif' })
    });
    expect(created.status).toBe(201);

    const duplicate = await app.request('/api/expense-categories', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ name: 'Perawatan taman fiktif' })
    });
    expect(duplicate.status).toBe(409);
    close();
  });

  it('menyimpan receipt PNG valid, membatasi ukuran dan signature, serta hanya membuka unduhan ber-auth', async () => {
    const { app, close, cookie } = await makeAuthedApp();
    await confirmOpening(app, cookie);
    const created = await createTransaction(app, cookie);
    const tx = await created.json();

    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    const form = new FormData();
    form.set('receipt', new File([png], 'nota.png', { type: 'image/png' }));
    const upload = await app.request(`/api/cash-transactions/${tx.id}/receipt`, {
      method: 'POST',
      headers: { cookie },
      body: form
    });
    expect(upload.status).toBe(200);

    const unauthenticated = await app.request(`/api/cash-transactions/${tx.id}/receipt`);
    expect(unauthenticated.status).toBe(401);

    const download = await app.request(`/api/cash-transactions/${tx.id}/receipt`, { headers: { cookie } });
    expect(download.status).toBe(200);
    expect(download.headers.get('content-type')).toBe('image/png');
    expect(download.headers.get('cache-control')).toContain('no-store');
    expect(new Uint8Array(await download.arrayBuffer())).toEqual(png);

    const twoFiles = new FormData();
    twoFiles.set('receipt', new File([png], 'nota.png', { type: 'image/png' }));
    twoFiles.set('extra', new File([png], 'extra.png', { type: 'image/png' }));
    const multiple = await app.request(`/api/cash-transactions/${tx.id}/receipt`, {
      method: 'POST',
      headers: { cookie },
      body: twoFiles
    });
    expect(multiple.status).toBe(400);

    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
    const jpegForm = new FormData();
    jpegForm.set('receipt', new File([jpeg], 'nota.jpg', { type: 'image/jpeg' }));
    const jpegUpload = await app.request(`/api/cash-transactions/${tx.id}/receipt`, {
      method: 'POST',
      headers: { cookie },
      body: jpegForm
    });
    expect(jpegUpload.status).toBe(200);

    const exactLimit = new Uint8Array(2 * 1024 * 1024);
    exactLimit.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const exactForm = new FormData();
    exactForm.set('receipt', new File([exactLimit], 'pas-2mb.png', { type: 'image/png' }));
    const exactUpload = await app.request(`/api/cash-transactions/${tx.id}/receipt`, {
      method: 'POST',
      headers: { cookie },
      body: exactForm
    });
    expect(exactUpload.status).toBe(200);

    const invalidForm = new FormData();
    invalidForm.set('receipt', new File([new Uint8Array([1, 2, 3])], 'nota.png', { type: 'image/png' }));
    const invalid = await app.request(`/api/cash-transactions/${tx.id}/receipt`, {
      method: 'POST',
      headers: { cookie },
      body: invalidForm
    });
    expect(invalid.status).toBe(400);

    const oversized = new Uint8Array(2 * 1024 * 1024 + 1);
    oversized.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const largeForm = new FormData();
    largeForm.set('receipt', new File([oversized], 'besar.png', { type: 'image/png' }));
    const tooLarge = await app.request(`/api/cash-transactions/${tx.id}/receipt`, {
      method: 'POST',
      headers: { cookie },
      body: largeForm
    });
    expect(tooLarge.status).toBe(413);
    close();
  });

  it('menolak upload foto nota untuk transaksi selain pengeluaran', async () => {
    const { app, close, cookie } = await makeAuthedApp();
    await confirmOpening(app, cookie);
    const created = await createTransaction(app, cookie, {
      kind: 'transfer',
      categoryId: null,
      transferToAccountId: 'cash',
      description: 'Pindah dana fiktif',
      idempotencyKey: 'transfer-no-receipt'
    });
    expect(created.status).toBe(201);
    const tx = await created.json();

    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const form = new FormData();
    form.set('receipt', new File([png], 'nota.png', { type: 'image/png' }));
    const upload = await app.request(`/api/cash-transactions/${tx.id}/receipt`, {
      method: 'POST',
      headers: { cookie },
      body: form
    });
    expect(upload.status).toBe(400);
    expect(await upload.json()).toEqual({ error: 'Foto nota hanya dapat dilampirkan pada pengeluaran.' });
    close();
  });

  it('menolak upload receipt sebelum opening dikonfirmasi', async () => {
    const { app, db, close, cookie } = await makeAuthedApp();
    const row = db.insert(cashTransactions).values({
      txDate: '2026-01-05',
      accountId: 'bca',
      kind: 'expense',
      categoryId: 1,
      description: 'Fixture langsung',
      amountSen: 100,
      transferToAccountId: null,
      receiptImage: null,
      receiptMime: null,
      entryKind: 'normal',
      reversesTxId: null,
      idempotencyKey: null,
      recordedBy: 1,
      createdAt: new Date().toISOString()
    }).returning().get();
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const form = new FormData();
    form.set('receipt', new File([png], 'nota.png', { type: 'image/png' }));
    const response = await app.request(`/api/cash-transactions/${row.id}/receipt`, {
      method: 'POST',
      headers: { cookie },
      body: form
    });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: 'CASH_OPENING_REQUIRED' });
    close();
  });

  it('melindungi seluruh endpoint kas tanpa session', async () => {
    const { app, close } = makeApp();
    for (const path of [
      '/api/cash-opening',
      '/api/cash-transactions?month=2026-01',
      '/api/cash-book?month=2026-01',
      '/api/expense-categories'
    ]) {
      const response = await app.request(path);
      expect(response.status).toBe(401);
    }
    close();
  });
});

describe('penguncian cutoff buku setelah opening', () => {
  async function putSettings(app: ReturnType<typeof createApp>, cookie: string, values: Record<string, unknown>) {
    return app.request('/api/settings', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify(values)
    });
  }

  it('menolak perubahan cutoff dua arah setelah confirm dan titik awal/saldo tetap stabil', async () => {
    const { app, close, cookie } = await makeAuthedApp();
    const confirm = await app.request('/api/cash-opening/confirm', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ month: '2026-01', balances: { bca: 100_000, cash: 0 } })
    });
    expect(confirm.status).toBe(201);

    const created = await createTransaction(app, cookie, {
      txDate: '2025-12-25',
      amountSen: 10_000,
      period: '2026-01',
      idempotencyKey: 'tx-cutoff-repro'
    });
    expect(created.status).toBe(201);

    const before = await app.request('/api/cash-book?month=2026-01', { headers: { cookie } });
    const beforeBody = await before.json();
    expect(beforeBody.startDate).toBe('2025-12-25');
    expect(beforeBody.accounts.find((row: { accountId: string }) => row.accountId === 'bca').closingBalanceSen).toBe(90_000);

    for (const day of [28, 20]) {
      const rejected = await putSettings(app, cookie, { book_cutoff_day: day });
      expect(rejected.status).toBe(409);
      expect(await rejected.json()).toEqual({ error: 'BOOK_CUTOFF_LOCKED' });
    }

    const settingsAfter = await app.request('/api/settings', { headers: { cookie } });
    expect((await settingsAfter.json()).book_cutoff_day).toBe(24);

    const after = await app.request('/api/cash-book?month=2026-01', { headers: { cookie } });
    const afterBody = await after.json();
    expect(afterBody.startDate).toBe('2025-12-25');
    expect(afterBody.accounts.find((row: { accountId: string }) => row.accountId === 'bca').closingBalanceSen).toBe(90_000);

    const list = await app.request('/api/cash-transactions?month=2026-01', { headers: { cookie } });
    expect(await list.json()).toHaveLength(1);
    close();
  });

  it('tetap mengizinkan nilai cutoff yang sama dan pengaturan lain setelah confirm', async () => {
    const { app, close, cookie } = await makeAuthedApp();
    await confirmOpening(app, cookie);

    const same = await putSettings(app, cookie, { book_cutoff_day: 24 });
    expect(same.status).toBe(200);

    const other = await putSettings(app, cookie, { treasurer_name: 'Bendahara Fiktif', billing_open_day: 26 });
    expect(other.status).toBe(200);
    close();
  });

  it('mengizinkan perubahan cutoff sebelum opening dikonfirmasi', async () => {
    const { app, close, cookie } = await makeAuthedApp();
    const changed = await putSettings(app, cookie, { book_cutoff_day: 28 });
    expect(changed.status).toBe(200);
    expect((await changed.json()).book_cutoff_day).toBe(28);
    close();
  });
});

describe('proyeksi query tanpa blob nota', () => {
  it('seleksi metadata dan ledger tidak memuat kolom receipt_image maupun receipt_mime', () => {
    const { db, close } = makeApp();
    const metaQuery = db.select(cashTransactionMetaColumns).from(cashTransactions).toSQL();
    expect(metaQuery.sql).not.toMatch(/"receipt_image"\s*(,|\sfrom\s)/);
    expect(metaQuery.sql).not.toMatch(/"receipt_mime"\s*(,|\sfrom\s)/);
    expect(metaQuery.sql).toContain('is not null');

    const ledgerQuery = db.select(cashLedgerTransactionColumns).from(cashTransactions).toSQL();
    expect(ledgerQuery.sql).not.toContain('receipt');
    close();
  });

  it('jalur daftar tidak menyeleksi blob meski nota tersimpan dan menyaring tanggal periode', async () => {
    const { app, db, close, cookie } = await makeAuthedApp();
    await confirmOpening(app, cookie);
    const created = await createTransaction(app, cookie);
    const tx = await created.json();

    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    const form = new FormData();
    form.set('receipt', new File([png], 'nota.png', { type: 'image/png' }));
    const upload = await app.request(`/api/cash-transactions/${tx.id}/receipt`, {
      method: 'POST',
      headers: { cookie },
      body: form
    });
    expect(upload.status).toBe(200);

    db.insert(cashTransactions).values({
      txDate: '2026-01-25',
      accountId: 'bca',
      kind: 'expense',
      categoryId: 1,
      description: 'Di luar periode Januari',
      amountSen: 1_000,
      transferToAccountId: null,
      receiptImage: Buffer.from(png),
      receiptMime: 'image/png',
      entryKind: 'normal',
      reversesTxId: null,
      idempotencyKey: null,
      recordedBy: 1,
      createdAt: new Date().toISOString()
    }).run();

    const rows = listCashTransactions(db, '2026-01');
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(tx.id);
    expect('receiptImage' in rows[0]).toBe(false);
    expect('receiptMime' in rows[0]).toBe(false);
    expect(rows[0].hasReceipt).toBe(1);

    const february = listCashTransactions(db, '2026-02');
    expect(february).toHaveLength(1);
    expect(february[0].description).toBe('Di luar periode Januari');
    close();
  });
});

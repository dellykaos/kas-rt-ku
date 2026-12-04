import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { createDatabase } from './db/index.js';
import { bankImports, bankTxMatches, payments } from './db/schema.js';
import { prepareBcaImport } from '../shared/bca.js';

type HouseholdResponse = { id: number; label: string; unique_code: number };
type PaymentResponse = { amount_sen: number; method: string; account_id: string; allocations: unknown[] };
type ManualRowResponse = { id: number; amount_sen: number };

const fixture = readFileSync(new URL('../shared/fixture_mutasi_bca_dummy.csv', import.meta.url), 'utf8');

function makeApp() {
  const database = createDatabase(':memory:');
  return { app: createApp({ db: database.db }), ...database };
}

function extractSessionCookie(response: Response): string {
  const setCookie = response.headers.get('set-cookie') ?? '';
  return setCookie.split(';')[0];
}

async function authedCookie(app: ReturnType<typeof createApp>): Promise<string> {
  const setup = await app.request('/api/auth/setup', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ passphrase: 'passphrase-rt-1' })
  });
  return extractSessionCookie(setup);
}

async function createHousehold(app: ReturnType<typeof createApp>, cookie: string, houseNumber: number, houseLetter: string) {
  const response = await app.request('/api/households', {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({
      house_number: houseNumber,
      house_letter: houseLetter,
      head_name: `Kepala Fiktif ${houseNumber}${houseLetter}`,
      wa_phone: null,
      billing_start_month: '2026-09',
      opening_arrears_months: 0
    })
  });
  expect(response.status).toBe(201);
  return response.json() as Promise<HouseholdResponse>;
}

async function fixturePayload(app: ReturnType<typeof createApp>, cookie: string, csv = fixture) {
  const rows = [];
  for (const [houseNumber, houseLetter] of [[1, ''], [6, ''], [6, 'A'], [10, ''], [10, 'A']] as const) {
    rows.push(await createHousehold(app, cookie, houseNumber, houseLetter));
  }
  const prepared = await prepareBcaImport(csv, {
    households: rows.map((row) => ({ id: row.id, label: row.label, uniqueCode: row.unique_code })),
    senderAliases: [],
    monthlyFeeSen: 20_000_000,
    billingOpenDay: 25,
    bookCutoffDay: 24
  });
  expect(prepared.ok).toBe(true);
  if (!prepared.ok) throw new Error('fixture tidak terparse');
  return { payload: prepared.value.payload, households: rows };
}

async function updateSettings(app: ReturnType<typeof createApp>, cookie: string, values: Record<string, number>) {
  const response = await app.request('/api/settings', {
    method: 'PUT',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify(values)
  });
  expect(response.status).toBe(200);
}

async function importFixture(app: ReturnType<typeof createApp>, cookie: string) {
  const { payload, households } = await fixturePayload(app, cookie);
  const response = await app.request('/api/bank-imports', {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify(payload)
  });
  return { response, households, payload };
}

describe('impor mutasi BCA', () => {
  it('memproses payload tersanitasi fixture: dua otomatis menjadi payment BCA, tiga masuk antrean manual', async () => {
    const { app, close } = makeApp();
    const cookie = await authedCookie(app);
    const { response } = await importFixture(app, cookie);

    expect(response.status).toBe(201);
    const body = await response.json();
    expect(body).toMatchObject({
      auto_count: 2,
      manual_count: 3,
      duplicate_count: 0,
      pending_count: 1,
      discarded_count: 3
    });

    const payments = await app.request('/api/payments', { headers: { cookie } });
    const paymentRows = await payments.json() as PaymentResponse[];
    expect(paymentRows).toHaveLength(2);
    expect(paymentRows.map((row) => row.amount_sen).sort((a, b) => a - b)).toEqual([20_006_100, 60_010_000]);
    expect(paymentRows.every((row) => row.method === 'transfer' && row.account_id === 'bca')).toBe(true);
    expect(paymentRows.find((row) => row.amount_sen === 20_006_100)!.allocations).toHaveLength(1);
    expect(paymentRows.find((row) => row.amount_sen === 60_010_000)!.allocations).toHaveLength(3);

    const manual = await app.request('/api/bank-transactions/manual', { headers: { cookie } });
    expect(manual.status).toBe(200);
    const manualRows = await manual.json() as ManualRowResponse[];
    expect(manualRows).toHaveLength(3);
    expect(manualRows.map((row) => row.amount_sen).sort((a, b) => a - b)).toEqual([15_006_100, 20_000_000, 20_007_000]);
    for (const row of manualRows) {
      expect(row).not.toHaveProperty('description');
      expect(row).not.toHaveProperty('sender_name');
      expect(row).not.toHaveProperty('branch');
    }

    close();
  });

  it('bersifat idempoten saat file yang sama atau tumpang tindih diimpor ulang', async () => {
    const { app, close } = makeApp();
    const cookie = await authedCookie(app);
    const first = await importFixture(app, cookie);
    expect(first.response.status).toBe(201);

    const second = await app.request('/api/bank-imports', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify(first.payload)
    });
    expect(second.status).toBe(200);
    expect(await second.json()).toMatchObject({
      auto_count: 0,
      manual_count: 0,
      duplicate_count: 5,
      pending_count: 1,
      discarded_count: 3
    });

    const payments = await app.request('/api/payments', { headers: { cookie } });
    expect(await payments.json()).toHaveLength(2);
    const manual = await app.request('/api/bank-transactions/manual', { headers: { cookie } });
    expect(await manual.json()).toHaveLength(3);

    close();
  });

  it('tetap menerima auto-match cadangan berita iuran ketika invariant nominal dan pengaturan masih cocok', async () => {
    const { app, close } = makeApp();
    const cookie = await authedCookie(app);
    const csv = fixture.replace(
      "'02/12/2026,SWITCHING CR TRF TRANSFER JOKO SUSILO,'0998,200000.00,CR",
      "'02/12/2026,TRSF E-BANKING CR 0212/FTSCY/WS95036         200000.00IURAN 6A                  JOKO SUSILO,'0000,200000.00,CR"
    );
    const { payload } = await fixturePayload(app, cookie, csv);

    const response = await app.request('/api/bank-imports', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify(payload)
    });

    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ auto_count: 3, manual_count: 2 });

    close();
  });

  it('menolak payload auto ketika tarif berubah antara preview dan simpan tanpa meninggalkan baris parsial', async () => {
    const { app, close, db } = makeApp();
    const cookie = await authedCookie(app);
    const { payload } = await fixturePayload(app, cookie);
    await updateSettings(app, cookie, { monthly_fee_sen: 30_000_000 });

    const response = await app.request('/api/bank-imports', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify(payload)
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'Konteks impor kedaluwarsa. Ulangi preview CSV sebelum menyimpan.' });
    expect(db.select().from(payments).all()).toHaveLength(0);
    expect(db.select().from(bankTxMatches).all()).toHaveLength(0);
    expect(db.select().from(bankImports).all()).toHaveLength(0);

    close();
  });

  it('menolak payload ketika cutoff bulan buku berubah antara preview dan simpan tanpa meninggalkan baris parsial', async () => {
    const { app, close, db } = makeApp();
    const cookie = await authedCookie(app);
    const { payload } = await fixturePayload(app, cookie);
    await updateSettings(app, cookie, { book_cutoff_day: 1 });

    const response = await app.request('/api/bank-imports', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify(payload)
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'Konteks impor kedaluwarsa. Ulangi preview CSV sebelum menyimpan.' });
    expect(db.select().from(payments).all()).toHaveLength(0);
    expect(db.select().from(bankTxMatches).all()).toHaveLength(0);
    expect(db.select().from(bankImports).all()).toHaveLength(0);

    close();
  });

  it('tetap mengenali duplikat tanpa memvalidasi ulang konteks untuk baris yang sudah tersimpan', async () => {
    const { app, close } = makeApp();
    const cookie = await authedCookie(app);
    const first = await importFixture(app, cookie);
    expect(first.response.status).toBe(201);
    await updateSettings(app, cookie, { monthly_fee_sen: 30_000_000, book_cutoff_day: 1 });

    const second = await app.request('/api/bank-imports', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify(first.payload)
    });

    expect(second.status).toBe(200);
    expect(await second.json()).toMatchObject({ duplicate_count: 5, auto_count: 0, manual_count: 0 });
    const paymentsResponse = await app.request('/api/payments', { headers: { cookie } });
    expect(await paymentsResponse.json()).toHaveLength(2);

    close();
  });

  it('konfirmasi manual membuat payment dengan nominal asli dan menyimpan alias pengirim hanya setelah dikonfirmasi', async () => {
    const { app, close } = makeApp();
    const cookie = await authedCookie(app);
    const imported = await importFixture(app, cookie);
    expect(imported.response.status).toBe(201);
    const household6A = imported.households.find((row) => row.label === '6A')!;

    const manualBefore = await app.request('/api/bank-transactions/manual', { headers: { cookie } });
    const manualRows = await manualBefore.json() as ManualRowResponse[];
    const joko = manualRows.find((row) => row.amount_sen === 20_000_000)!;
    const confirmed = await app.request(`/api/bank-transactions/${joko.id}/confirm`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ household_id: household6A.id, months_count: 1, sender_name: 'JOKO SUSILO' })
    });

    expect(confirmed.status).toBe(201);
    const payment = await confirmed.json();
    expect(payment).toMatchObject({
      household_id: household6A.id,
      amount_sen: 20_000_000,
      method: 'transfer',
      account_id: 'bca'
    });

    const aliases = await app.request('/api/sender-aliases', { headers: { cookie } });
    expect(await aliases.json()).toEqual([
      expect.objectContaining({ sender_name: 'JOKO SUSILO', household_id: household6A.id })
    ]);
    const manualAfter = await app.request('/api/bank-transactions/manual', { headers: { cookie } });
    expect(await manualAfter.json()).toHaveLength(2);

    close();
  });

  it('tombol bukan iuran membuang baris manual tanpa membuat payment', async () => {
    const { app, close } = makeApp();
    const cookie = await authedCookie(app);
    const imported = await importFixture(app, cookie);
    expect(imported.response.status).toBe(201);

    const manualBefore = await app.request('/api/bank-transactions/manual', { headers: { cookie } });
    const row = (await manualBefore.json())[0];
    const discarded = await app.request(`/api/bank-transactions/${row.id}/not-iuran`, {
      method: 'POST',
      headers: { cookie }
    });
    expect(discarded.status).toBe(200);

    const manualAfter = await app.request('/api/bank-transactions/manual', { headers: { cookie } });
    expect(await manualAfter.json()).toHaveLength(2);
    const payments = await app.request('/api/payments', { headers: { cookie } });
    expect(await payments.json()).toHaveLength(2);

    close();
  });
});

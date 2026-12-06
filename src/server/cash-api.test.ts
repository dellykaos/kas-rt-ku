import { describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { createDatabase } from './db/index.js';
import { jakartaDateString } from './cash-book.js';
import { bookMonth } from '../shared/domain.js';

function makeApp() {
  const database = createDatabase(':memory:');
  return { app: createApp({ db: database.db }), ...database };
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

describe('cash transaction API reversal metadata', () => {
  it('menyertakan reversedByTxId pada transaksi asal agar UI tidak menawarkan koreksi kedua', async () => {
    const { app, close } = makeApp();
    const cookie = await authedCookie(app);
    const today = jakartaDateString(new Date());
    const period = bookMonth(today);

    const opening = await app.request('/api/cash-opening/confirm', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ month: period, balances: { bca: 1_000_000, cash: 0 } })
    });
    expect(opening.status).toBe(201);

    const created = await app.request('/api/cash-transactions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({
        txDate: today,
        kind: 'expense',
        accountId: 'bca',
        categoryId: 1,
        description: 'Pengeluaran fiktif',
        amountSen: 100_000,
        period,
        idempotencyKey: 'reversal-meta-test'
      })
    });
    expect(created.status).toBe(201);
    const original = await created.json();

    const reversed = await app.request(`/api/cash-transactions/${original.id}/reverse`, {
      method: 'POST',
      headers: { cookie }
    });
    expect(reversed.status).toBe(201);
    const reversal = await reversed.json();

    const list = await app.request(`/api/cash-transactions?month=${period}`, { headers: { cookie } });
    expect(list.status).toBe(200);
    const rows = await list.json();
    const originalRow = rows.find((row: { id: number }) => row.id === original.id);
    expect(originalRow.reversedByTxId).toBe(reversal.id);

    close();
  });

  it('membaca metadata reversal daftar tanpa query tambahan per baris', async () => {
    const { app, sqlite, close } = makeApp();
    const cookie = await authedCookie(app);
    const today = jakartaDateString(new Date());
    const period = bookMonth(today);

    const opening = await app.request('/api/cash-opening/confirm', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ month: period, balances: { bca: 1_000_000, cash: 0 } })
    });
    expect(opening.status).toBe(201);

    for (const key of ['batch-reversal-a', 'batch-reversal-b']) {
      const created = await app.request('/api/cash-transactions', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({
          txDate: today,
          kind: 'expense',
          accountId: 'bca',
          categoryId: 1,
          description: `Pengeluaran fiktif ${key}`,
          amountSen: 100_000,
          period,
          idempotencyKey: key
        })
      });
      expect(created.status).toBe(201);
      const original = await created.json();
      const reversed = await app.request(`/api/cash-transactions/${original.id}/reverse`, {
        method: 'POST',
        headers: { cookie }
      });
      expect(reversed.status).toBe(201);
    }

    let cashTransactionSelectCount = 0;
    const originalPrepare = sqlite.prepare.bind(sqlite) as typeof sqlite.prepare;
    (sqlite as unknown as { prepare: typeof sqlite.prepare }).prepare = ((source: string) => {
      if (/^\s*select[\s\S]*from\s+"cash_transactions"/i.test(source)) {
        cashTransactionSelectCount += 1;
      }
      return originalPrepare(source);
    }) as typeof sqlite.prepare;

    try {
      const list = await app.request(`/api/cash-transactions?month=${period}`, { headers: { cookie } });
      expect(list.status).toBe(200);
      expect(await list.json()).toHaveLength(4);
    } finally {
      (sqlite as unknown as { prepare: typeof sqlite.prepare }).prepare = originalPrepare;
    }
    expect(cashTransactionSelectCount).toBeLessThanOrEqual(2);
    close();
  });
});

import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseSeedDemoArgs, runSeedDemo } from '../../scripts/seed-demo.js';
import { createApi } from './app.js';
import { readCashOpening } from './cash-book.js';
import { createDatabase } from './db/index.js';
import {
  accounts,
  bankTxMatches,
  cashTransactions,
  householdStatusChanges,
  households,
  payments,
  settings,
  users,
  waReminders
} from './db/schema.js';
import { parseBcaCsv, prepareBcaImport } from '../shared/bca.js';
import { calculateCashLedger, cashBookPeriod } from '../shared/cash-ledger.js';
import { bookMonth } from '../shared/domain.js';

const fixedNow = new Date(2026, 11, 7, 12, 0, 0);
const monthlyFeeSen = 20_000_000;
const tempDirs: string[] = [];

function tempDbPath(name = 'demo.db') {
  const dir = mkdtempSync(join(tmpdir(), 'kasrt-seed-demo-test-'));
  tempDirs.push(dir);
  return join(dir, name);
}

type TestDatabase = ReturnType<typeof createDatabase>['db'];

function insertUserRow(db: TestDatabase): number {
  return db.insert(users).values({
    username: 'bendahara',
    passphraseHash: 'hash-uji',
    displayName: 'Bendahara',
    role: 'bendahara',
    isActive: true,
    authVersion: 1,
    createdAt: new Date().toISOString()
  }).returning({ id: users.id }).get().id;
}

function insertHouseholdRow(db: TestDatabase): number {
  return db.insert(households).values({
    houseNumber: 1,
    houseLetter: 'A',
    label: '1A',
    uniqueCode: 11,
    headName: 'Kepala Uji (Demo)',
    waPhone: null,
    billingStartMonth: '2026-09',
    openingArrearsMonths: 0,
    createdAt: new Date().toISOString()
  }).returning({ id: households.id }).get().id;
}

function insertNonEmptyFixture(db: TestDatabase, table: 'users' | 'households' | 'payments' | 'cash_transactions'): void {
  if (table === 'users') {
    insertUserRow(db);
    return;
  }
  if (table === 'households') {
    insertHouseholdRow(db);
    return;
  }

  const userId = insertUserRow(db);
  if (table === 'payments') {
    const householdId = insertHouseholdRow(db);
    db.insert(payments).values({
      householdId,
      paidOn: '2026-12-01',
      monthsCount: 1,
      amountSen: monthlyFeeSen,
      method: 'cash',
      accountId: 'cash',
      entryKind: 'normal',
      reversesPaymentId: null,
      idempotencyKey: 'uji-payment',
      recordedBy: userId,
      createdAt: new Date().toISOString()
    }).run();
    return;
  }

  db.insert(cashTransactions).values({
    txDate: '2026-12-01',
    accountId: 'cash',
    kind: 'other_income',
    categoryId: null,
    description: 'Pemasukan uji',
    amountSen: 1000,
    transferToAccountId: null,
    entryKind: 'normal',
    reversesTxId: null,
    idempotencyKey: 'uji-cash',
    recordedBy: userId,
    createdAt: new Date().toISOString()
  }).run();
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop() as string, { recursive: true, force: true });
  }
});

describe('validasi target seed demo', () => {
  it('menolak jalan tanpa --db', () => {
    expect(() => parseSeedDemoArgs([])).toThrow('--db wajib diisi');
  });

  it('tidak memakai DB_PATH sebagai fallback saat --db tidak diberikan', () => {
    expect(() => parseSeedDemoArgs([], { DB_PATH: '/tmp/x/demo.db' })).toThrow('--db wajib diisi');
  });

  it.each([
    '/data/kas-rt.db',
    'data/kas-rt.db',
    '/tmp/cadangan/data/kas-rt.db'
  ])('menolak path production %s walaupun memakai --force', (path) => {
    expect(() => parseSeedDemoArgs(['--db', path, '--force'])).toThrow('path production');
  });

  it('menolak varian kapitalisasi path production walaupun memakai --force', () => {
    expect(() => parseSeedDemoArgs(['--db', './Data/Kas-RT.db', '--force'])).toThrow('path production');
  });

  it('menolak path production yang dijangkau lewat symlink direktori tanpa DB_PATH', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kasrt-seed-prod-link-test-'));
    tempDirs.push(dir);
    const dataDir = join(dir, 'data');
    mkdirSync(dataDir);
    writeFileSync(join(dataDir, 'kas-rt.db'), '');
    symlinkSync(dataDir, join(dir, 'dblink'));

    expect(() => parseSeedDemoArgs(['--db', join(dir, 'dblink', 'kas-rt.db'), '--force'], {})).toThrow('path production');
  });

  it('menolak symlink target yang sama dengan DB_PATH walaupun memakai --force', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kasrt-seed-link-test-'));
    tempDirs.push(dir);
    const realPath = join(dir, 'real.db');
    const linkPath = join(dir, 'link.db');
    writeFileSync(realPath, '');
    symlinkSync(realPath, linkPath);

    expect(() => parseSeedDemoArgs(['--db', linkPath, '--force'], { DB_PATH: realPath })).toThrow('DB_PATH');
  });

  it('menolak path yang sama dengan DB_PATH walaupun memakai --force', () => {
    const dbPath = resolve(tempDbPath());
    expect(() => parseSeedDemoArgs(['--db', dbPath, '--force'], { DB_PATH: dbPath })).toThrow('DB_PATH');
  });

  it.each(['users', 'households', 'payments', 'cash_transactions'] as const)(
    'menolak database non-kosong karena tabel %s tanpa --force',
    async (table) => {
      const dbPath = tempDbPath();
      const database = createDatabase(dbPath);
      insertNonEmptyFixture(database.db, table);
      database.close();

      await expect(runSeedDemo({ dbPath, now: fixedNow })).rejects.toThrow('tidak kosong');
    }
  );

  it('mengosongkan data domain lama saat --force untuk seed ulang demo', async () => {
    const dbPath = tempDbPath();
    await runSeedDemo({ dbPath, now: fixedNow });

    const summary = await runSeedDemo({ dbPath, force: true, now: fixedNow });
    expect(summary.householdCount).toBe(46);

    const database = createDatabase(dbPath);
    expect(database.db.select().from(households).all()).toHaveLength(46);
    const demoUsers = database.db.select().from(users).all();
    expect(demoUsers).toHaveLength(3);
    expect(Object.fromEntries(demoUsers.map((row) => [row.username, row.role]))).toEqual({
      bendahara: 'bendahara',
      'rt.demo': 'rt',
      'viewer.demo': 'viewer'
    });
    expect(demoUsers.every((row) => row.isActive)).toBe(true);
    database.close();
  });

  it('menolak target di dalam tree repo di luar data/ karena CSV hasil seed tidak boleh ter-commit', async () => {
    await expect(runSeedDemo({
      dbPath: resolve('scripts/demo-data/seed-guard-test.db'),
      now: fixedNow
    })).rejects.toThrow('tree repo');
  });

  it('menolak target di volume production /data karena CSV sidecar akan ditulis di sana', async () => {
    await expect(runSeedDemo({ dbPath: '/data/demo.db', now: fixedNow })).rejects.toThrow('direktori production');
  });

  it('menolak --db yang collide dengan basename CSV sebelum membuat database', async () => {
    const dbPath = tempDbPath('mutasi-bca-demo.csv');

    await expect(runSeedDemo({ dbPath, now: fixedNow })).rejects.toThrow('sama dengan database target');
    expect(existsSync(dbPath)).toBe(false);
  });

  it('menolak CSV destination yang collide dengan DB_PATH tanpa mengubah database itu', async () => {
    const dbPath = tempDbPath('demo.db');
    const protectedDbPath = join(dirname(dbPath), 'mutasi-bca-demo.csv');
    const protectedDatabase = createDatabase(protectedDbPath);
    protectedDatabase.close();
    const before = readFileSync(protectedDbPath);
    const previousDbPath = process.env.DB_PATH;
    process.env.DB_PATH = protectedDbPath;

    try {
      await expect(runSeedDemo({ dbPath, now: fixedNow })).rejects.toThrow('sama dengan database target atau DB_PATH');
      expect(readFileSync(protectedDbPath)).toEqual(before);
      expect(existsSync(dbPath)).toBe(false);
    } finally {
      if (previousDbPath === undefined) {
        delete process.env.DB_PATH;
      } else {
        process.env.DB_PATH = previousDbPath;
      }
    }
  });

  it('menolak CSV destination symlink tanpa mengubah database scratch targetnya', async () => {
    const dbPath = tempDbPath('demo.db');
    const dir = dirname(dbPath);
    const csvPath = join(dir, 'mutasi-bca-demo.csv');
    const protectedDbPath = join(dir, 'protected.db');
    const protectedDatabase = createDatabase(protectedDbPath);
    protectedDatabase.close();
    const before = readFileSync(protectedDbPath);
    symlinkSync(protectedDbPath, csvPath);

    await expect(runSeedDemo({ dbPath, now: fixedNow })).rejects.toThrow('symlink atau hardlink');
    expect(readFileSync(protectedDbPath)).toEqual(before);
    expect(readFileSync(csvPath)).toEqual(before);
    expect(statSync(csvPath).ino).toBe(statSync(protectedDbPath).ino);
    expect(existsSync(dbPath)).toBe(false);
  });

  it('menolak CSV destination hardlink tanpa mengubah database scratch targetnya', async () => {
    const dbPath = tempDbPath('demo.db');
    const dir = dirname(dbPath);
    const csvPath = join(dir, 'mutasi-bca-demo.csv');
    const protectedDbPath = join(dir, 'protected.db');
    const protectedDatabase = createDatabase(protectedDbPath);
    protectedDatabase.close();
    const before = readFileSync(protectedDbPath);
    linkSync(protectedDbPath, csvPath);

    await expect(runSeedDemo({ dbPath, now: fixedNow })).rejects.toThrow('symlink atau hardlink');
    expect(readFileSync(protectedDbPath)).toEqual(before);
    expect(readFileSync(csvPath)).toEqual(before);
    expect(statSync(csvPath).ino).toBe(statSync(protectedDbPath).ino);
    expect(existsSync(dbPath)).toBe(false);
  });

  it('menolak --db symlink yang menunjuk ke CSV destination walaupun target masih belum ada', async () => {
    const dbPath = tempDbPath('demo-link.db');
    const csvPath = join(dirname(dbPath), 'mutasi-bca-demo.csv');
    symlinkSync(csvPath, dbPath);

    await expect(runSeedDemo({ dbPath, now: fixedNow })).rejects.toThrow('sama dengan database target atau DB_PATH');
    expect(existsSync(csvPath)).toBe(false);
  });

  it('menolak DB_PATH symlink yang menjadi alias kanonis CSV destination', async () => {
    const dbPath = tempDbPath('demo.db');
    const dir = dirname(dbPath);
    const csvPath = join(dir, 'mutasi-bca-demo.csv');
    const dbPathAlias = join(dir, 'dbpath-alias.db');
    writeFileSync(csvPath, 'csv lama');
    symlinkSync(csvPath, dbPathAlias);
    const previousDbPath = process.env.DB_PATH;
    process.env.DB_PATH = dbPathAlias;

    try {
      await expect(runSeedDemo({ dbPath, now: fixedNow })).rejects.toThrow('sama dengan database target atau DB_PATH');
      expect(readFileSync(csvPath, 'utf8')).toBe('csv lama');
      expect(existsSync(dbPath)).toBe(false);
    } finally {
      if (previousDbPath === undefined) {
        delete process.env.DB_PATH;
      } else {
        process.env.DB_PATH = previousDbPath;
      }
    }
  });

  it('menolak DB_PATH hardlink yang berbagi inode dengan CSV destination', async () => {
    const dbPath = tempDbPath('demo.db');
    const dir = dirname(dbPath);
    const csvPath = join(dir, 'mutasi-bca-demo.csv');
    const dbPathAlias = join(dir, 'dbpath-alias.db');
    writeFileSync(csvPath, 'csv lama');
    linkSync(csvPath, dbPathAlias);
    const previousDbPath = process.env.DB_PATH;
    process.env.DB_PATH = dbPathAlias;

    try {
      await expect(runSeedDemo({ dbPath, now: fixedNow })).rejects.toThrow('sama dengan database target atau DB_PATH');
      expect(readFileSync(csvPath, 'utf8')).toBe('csv lama');
      expect(statSync(csvPath).ino).toBe(statSync(dbPathAlias).ino);
      expect(existsSync(dbPath)).toBe(false);
    } finally {
      if (previousDbPath === undefined) {
        delete process.env.DB_PATH;
      } else {
        process.env.DB_PATH = previousDbPath;
      }
    }
  });

  it('menolak CSV destination yang sudah berupa direktori sebelum membuat database', async () => {
    const dbPath = tempDbPath('demo.db');
    const csvPath = join(dirname(dbPath), 'mutasi-bca-demo.csv');
    mkdirSync(csvPath);

    await expect(runSeedDemo({ dbPath, now: fixedNow })).rejects.toThrow('bukan file reguler');
    expect(existsSync(dbPath)).toBe(false);
  });
});

describe('seed demo end-to-end', () => {
  it('mengisi dataset fiktif lengkap lewat jalur API produksi', async () => {
    const dbPath = tempDbPath();
    const summary = await runSeedDemo({ dbPath, now: fixedNow });
    expect(summary.householdCount).toBe(46);

    const database = createDatabase(dbPath);
    const { db } = database;
    const householdRows = db.select().from(households).all();
    expect(householdRows).toHaveLength(46);
    expect(new Set(householdRows.map((row) => row.uniqueCode)).size).toBe(46);

    const byLabel = new Map(householdRows.map((row) => [row.label, row]));
    expect(byLabel.get('1A')?.uniqueCode).toBe(11);
    expect(byLabel.get('6A')?.uniqueCode).toBe(61);
    expect(byLabel.get('6B')?.uniqueCode).toBe(62);
    expect(byLabel.get('10')?.uniqueCode).toBe(100);
    expect(byLabel.get('10A')?.uniqueCode).toBe(101);
    expect(byLabel.get('17A')?.uniqueCode).toBe(171);
    expect(byLabel.get('17B')?.uniqueCode).toBe(172);

    for (const row of householdRows) {
      expect(row.headName).toMatch(/ \(Demo\)$/);
      if (row.waPhone !== null) {
        expect(row.waPhone).toMatch(/^62812000000\d{2}$/);
      }
    }

    const statusRows = db.select().from(householdStatusChanges).all();
    expect(statusRows.filter((row) => row.status === 'kosong').length).toBeGreaterThanOrEqual(2);
    expect(statusRows.some((row) => row.status === 'disita')).toBe(true);

    const settingRows = db.select().from(settings).all();
    const settingsByKey = new Map(settingRows.map((row) => [row.key, row.value]));
    expect(settingsByKey.get('demo_mode')).toBe('1');
    expect(settingsByKey.get('bca_account_no')).toBe('1234567890');
    expect(settingsByKey.get('bca_account_name')).toBe('BENDAHARA CONTOH');

    const api = createApi(db);
    const setupState = await api.request('/auth/setup');
    expect(setupState.status).toBe(200);
    expect(await setupState.json()).toEqual({ needsSetup: false, demoMode: true });

    const login = await api.request('/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ passphrase: 'demo-kasrt' })
    });
    expect(login.status).toBe(200);
    const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0];

    const userMutation = await api.request('/users', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie, 'x-kasrt-request': 'users' },
      body: JSON.stringify({ username: 'viewer2', displayName: 'Viewer 2', role: 'viewer', passphrase: 'passphrase-baru-1' })
    });
    expect(userMutation.status).toBe(403);
    const demoPassphraseChange = await api.request('/auth/change-passphrase', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie, 'x-kasrt-request': 'change-passphrase' },
      body: JSON.stringify({ currentPassphrase: 'demo-kasrt', newPassphrase: 'passphrase-baru-1' })
    });
    expect(demoPassphraseChange.status).toBe(403);

    const opening = readCashOpening(db);
    expect(opening.status).toBe('confirmed');
    expect(opening.month).toBe('2026-09');

    const cashRows = db.select().from(cashTransactions).all();
    const expenses = cashRows.filter((row) => row.kind === 'expense');
    expect(expenses.length).toBeGreaterThanOrEqual(40);
    expect(new Set(expenses.map((row) => row.categoryId)).size).toBeGreaterThanOrEqual(3);
    expect(cashRows.some((row) => row.kind === 'other_income')).toBe(true);
    expect(cashRows.filter((row) => row.kind === 'transfer')).toHaveLength(1);
    expect(cashRows.every((row) => row.idempotencyKey !== null)).toBe(true);

    const paymentRows = db.select().from(payments).all();
    const householdById = new Map(householdRows.map((row) => [row.id, row]));
    const transferRows = paymentRows.filter((row) => row.method === 'transfer');
    expect(transferRows.length).toBeGreaterThan(20);
    for (const row of transferRows) {
      const household = householdById.get(row.householdId);
      expect(household).toBeDefined();
      expect(row.amountSen).toBe(row.monthsCount * monthlyFeeSen + (household?.uniqueCode ?? 0) * 100);
    }
    expect(transferRows.some((row) => householdById.get(row.householdId)?.label === '6A' && row.monthsCount === 1 && row.amountSen === 20_006_100)).toBe(true);
    expect(transferRows.some((row) => householdById.get(row.householdId)?.label === '10' && row.monthsCount === 3 && row.amountSen === 60_010_000)).toBe(true);
    expect(transferRows.some((row) => householdById.get(row.householdId)?.label === '17B' && row.monthsCount === 2 && row.amountSen === 40_017_200)).toBe(true);
    const cicilanRows = transferRows.filter((row) => householdById.get(row.householdId)?.label === '2' && row.monthsCount === 2);
    expect(cicilanRows.length).toBeGreaterThanOrEqual(2);
    expect(paymentRows.some((row) => row.method === 'cash')).toBe(true);

    const accountRows = db.select().from(accounts).all();
    const expectedClosing = accountRows.reduce((total, row) => total + row.openingBalanceSen, 0)
      + paymentRows.reduce((total, row) => total + row.amountSen, 0)
      + cashRows.filter((row) => row.kind === 'other_income').reduce((total, row) => total + row.amountSen, 0)
      - expenses.reduce((total, row) => total + row.amountSen, 0);
    const ledger = calculateCashLedger({
      openingMonth: opening.month as string,
      period: '2026-12',
      settings: { billingOpenDay: 25, bookCutoffDay: 24 },
      accounts: accountRows.map((row) => ({ id: row.id, openingBalanceSen: row.openingBalanceSen })),
      payments: paymentRows.map((row) => ({ accountId: row.accountId, paidOn: row.paidOn, amountSen: row.amountSen })),
      cashTransactions: cashRows.map((row) => ({
        txDate: row.txDate,
        kind: row.kind,
        accountId: row.accountId,
        transferToAccountId: row.transferToAccountId,
        amountSen: row.amountSen
      }))
    });
    expect(ledger.totalClosingBalanceSen).toBe(expectedClosing);

    const reminderRows = db.select().from(waReminders).all();
    expect(reminderRows.length).toBeGreaterThanOrEqual(8);
    expect(new Set(reminderRows.map((row) => row.householdId)).size).toBeGreaterThanOrEqual(2);

    const arrearsResponse = await api.request('/arrears?date=2026-12-07', { headers: { cookie } });
    expect(arrearsResponse.status).toBe(200);
    const arrearsBody = await arrearsResponse.json() as {
      households: Array<{ household_id: number; arrears_months: number }>;
    };
    const arrearsMonths = arrearsBody.households.map((row) => row.arrears_months);
    expect(arrearsMonths).toContain(1);
    expect(arrearsMonths.some((months) => months >= 2)).toBe(true);
    expect(arrearsBody.households.length).toBeLessThan(householdRows.length);

    const guardedHouseholdId = reminderRows[0]?.householdId;
    expect(guardedHouseholdId).toBeDefined();
    const deleteGuarded = await api.request(`/households/${guardedHouseholdId}`, {
      method: 'DELETE',
      headers: { cookie }
    });
    expect(deleteGuarded.status).toBe(400);

    const matchRows = db.select().from(bankTxMatches).all();
    expect(matchRows.length).toBeGreaterThan(20);
    expect(matchRows.some((row) => row.amountSen === 500_000_000)).toBe(false);
    expect(matchRows.some((row) => row.amountSen === 7_550_000)).toBe(false);
    expect(matchRows.some((row) => row.amountSen === 1_500_000)).toBe(false);
    expect(matchRows.every((row) => row.matchReason !== 'debit' && row.matchReason !== 'other-credit')).toBe(true);

    expectDemoPrivacyRowsAbsent(database);

    database.close();
  }, 30000);
});

type DemoBalanceEvent = {
  date: string;
  direction: 'debit' | 'credit';
  accountId: string;
  amountSen: number;
  label: string;
};

function monthsInclusive(startMonth: string, endMonth: string): string[] {
  const [startYear, startMonthNumber] = startMonth.split('-').map(Number);
  const [endYear, endMonthNumber] = endMonth.split('-').map(Number);
  const startIndex = startYear * 12 + startMonthNumber;
  const endIndex = endYear * 12 + endMonthNumber;
  const months: string[] = [];
  for (let index = startIndex; index <= endIndex; index += 1) {
    const year = Math.floor((index - 1) / 12);
    const monthNumber = index - year * 12;
    months.push(`${year}-${String(monthNumber).padStart(2, '0')}`);
  }
  return months;
}

describe('saldo akun demo tidak pernah negatif', () => {
  it.each([
    ['2026-12-01', new Date(2026, 11, 1, 12)],
    ['2026-12-07', new Date(2026, 11, 7, 12)],
    ['2026-12-24', new Date(2026, 11, 24, 12)],
    ['2026-12-28', new Date(2026, 11, 28, 12)],
    ['2027-03-15', new Date(2027, 2, 15, 12)]
  ] as const)('saldo berjalan dan closing non-negatif untuk seed %s', async (_label, now) => {
    const dbPath = tempDbPath();
    await runSeedDemo({ dbPath, now });

    const database = createDatabase(dbPath);
    try {
      const { db } = database;
      const accountRows = db.select().from(accounts).all();
      const paymentRows = db.select().from(payments).all();
      const cashRows = db.select().from(cashTransactions).all();

      const events: DemoBalanceEvent[] = [];
      for (const row of paymentRows) {
        events.push({
          date: row.paidOn,
          direction: 'credit',
          accountId: row.accountId,
          amountSen: row.amountSen,
          label: `payment #${row.id}`
        });
      }
      for (const row of cashRows) {
        if (row.kind === 'expense') {
          events.push({
            date: row.txDate,
            direction: 'debit',
            accountId: row.accountId,
            amountSen: row.amountSen,
            label: row.description
          });
        } else if (row.kind === 'other_income') {
          events.push({
            date: row.txDate,
            direction: 'credit',
            accountId: row.accountId,
            amountSen: row.amountSen,
            label: row.description
          });
        } else {
          events.push({
            date: row.txDate,
            direction: 'debit',
            accountId: row.accountId,
            amountSen: row.amountSen,
            label: row.description
          });
          if (!row.transferToAccountId) {
            throw new Error('Transfer demo tanpa akun tujuan.');
          }
          events.push({
            date: row.txDate,
            direction: 'credit',
            accountId: row.transferToAccountId,
            amountSen: row.amountSen,
            label: row.description
          });
        }
      }
      events.sort((first, second) => {
        const byDate = first.date.localeCompare(second.date);
        if (byDate !== 0) {
          return byDate;
        }
        return (first.direction === 'debit' ? 0 : 1) - (second.direction === 'debit' ? 0 : 1);
      });

      const runningBalances = new Map(accountRows.map((row) => [row.id, row.openingBalanceSen]));
      const runningViolations: string[] = [];
      for (const event of events) {
        const currentBalance = runningBalances.get(event.accountId);
        if (currentBalance === undefined) {
          throw new Error(`Akun demo tidak dikenal: ${event.accountId}.`);
        }
        const nextBalance = currentBalance + (event.direction === 'credit' ? event.amountSen : -event.amountSen);
        runningBalances.set(event.accountId, nextBalance);
        if (nextBalance < 0) {
          runningViolations.push(`${event.accountId} ${nextBalance} setelah ${event.label} pada ${event.date}`);
        }
      }
      expect(runningViolations).toEqual([]);

      const opening = readCashOpening(db);
      const seedMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
      const ledgerViolations: string[] = [];
      for (const period of monthsInclusive(opening.month as string, seedMonth)) {
        const ledger = calculateCashLedger({
          openingMonth: opening.month as string,
          period,
          settings: { billingOpenDay: 25, bookCutoffDay: 24 },
          accounts: accountRows.map((row) => ({ id: row.id, openingBalanceSen: row.openingBalanceSen })),
          payments: paymentRows.map((row) => ({ accountId: row.accountId, paidOn: row.paidOn, amountSen: row.amountSen })),
          cashTransactions: cashRows.map((row) => ({
            txDate: row.txDate,
            kind: row.kind,
            accountId: row.accountId,
            transferToAccountId: row.transferToAccountId,
            amountSen: row.amountSen
          }))
        });
        for (const account of ledger.accounts) {
          if (account.closingBalanceSen < 0) {
            ledgerViolations.push(`${account.accountId} ${account.closingBalanceSen} pada periode ${period}`);
          }
        }
      }
      expect(ledgerViolations).toEqual([]);
    } finally {
      database.close();
    }
  }, 30000);
});

type CashSummaryTestResponse = {
  status: string;
  totals?: {
    incomeSen: number;
  };
};

async function loginDemoCookie(api: ReturnType<typeof createApi>): Promise<string> {
  const login = await api.request('/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ passphrase: 'demo-kasrt' })
  });
  expect(login.status).toBe(200);
  return (login.headers.get('set-cookie') ?? '').split(';')[0];
}

async function cashIncomeSen(api: ReturnType<typeof createApi>, cookie: string, month: string): Promise<number> {
  const response = await api.request(`/summary/cash?month=${month}`, { headers: { cookie } });
  expect(response.status).toBe(200);
  const body = await response.json() as CashSummaryTestResponse;
  if (body.status !== 'ready' || !body.totals) {
    throw new Error(`Ringkasan kas ${month} belum ready: ${body.status}`);
  }
  return body.totals.incomeSen;
}

function isoDateOnly(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function expectDemoPrivacyRowsAbsent(database: ReturnType<typeof createDatabase>): void {
  const tableNames = database.sqlite.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '__drizzle%'"
  ).all() as Array<{ name: string }>;
  const serializedTables = JSON.stringify(tableNames.flatMap((table) => (
    database.sqlite.prepare(`SELECT * FROM "${table.name}"`).all()
  )));
  expect(serializedTables).not.toContain('PT CONTOH SEJAHTERA');
  expect(serializedTables).not.toContain('WARUNG CONTOH');
  expect(serializedTables).not.toContain('BIAYA ADM');
}

describe('mutasi demo hasil seed', () => {
  it.each([
    ['2026-12-07', new Date(2026, 11, 7, 12), '2026-11-25', '2026-12-24'],
    ['2026-12-26', new Date(2026, 11, 26, 12), '2026-12-25', '2027-01-24'],
    ['2027-01-01', new Date(2027, 0, 1, 12), '2026-12-25', '2027-01-24'],
    ['2027-04-10', new Date(2027, 3, 10, 12), '2027-03-25', '2027-04-24'],
    ['2027-06-25', new Date(2027, 5, 25, 12), '2027-06-25', '2027-07-24']
  ] as const)('mengikuti periode buku berjalan untuk seed %s', async (_label, now, expectedStartDate, expectedEndDate) => {
    const dbPath = tempDbPath();
    const summary = await runSeedDemo({ dbPath, now });
    const csvPath = join(dirname(dbPath), 'mutasi-bca-demo.csv');
    expect(summary.mutasiCsvPath).toBe(csvPath);

    const csv = readFileSync(csvPath, 'utf8');
    expect(csv).toContain('1234567890');
    expect(csv).toContain('BENDAHARA CONTOH');
    expect(csv).toContain('BUDI SANTOSA DEMO');
    const parsed = parseBcaCsv(csv);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) {
      return;
    }

    const currentBookMonth = bookMonth(now, { billingOpenDay: 25, bookCutoffDay: 24 });
    const period = cashBookPeriod(currentBookMonth, { billingOpenDay: 25, bookCutoffDay: 24 });
    expect(period).toEqual({ startDate: expectedStartDate, endDate: expectedEndDate });
    const today = isoDateOnly(now);
    const txDates = parsed.value.transactions
      .map((row) => row.txDate)
      .filter((row): row is string => row !== null);
    expect(txDates).toHaveLength(6);
    for (const txDate of txDates) {
      expect(txDate >= period.startDate, `${txDate} sebelum ${period.startDate}`).toBe(true);
      expect(txDate <= period.endDate, `${txDate} setelah ${period.endDate}`).toBe(true);
      expect(txDate <= today, `${txDate} setelah now ${today}`).toBe(true);
    }
    if (_label === '2026-12-26') {
      expect(txDates.every((row) => row === '2026-12-25' || row === '2026-12-26')).toBe(true);
    }

    const database = createDatabase(dbPath);
    try {
      const api = createApi(database.db, { now: () => now });
      const cookie = await loginDemoCookie(api);
      const householdRows = database.db.select().from(households).all();
      const prepared = await prepareBcaImport(csv, {
        households: householdRows.map((row) => ({
          id: row.id,
          label: row.label,
          uniqueCode: row.uniqueCode
        })),
        senderAliases: [],
        monthlyFeeSen,
        billingOpenDay: 25,
        bookCutoffDay: 24
      });
      expect(prepared.ok).toBe(true);
      if (!prepared.ok) {
        return;
      }
      expect(prepared.value.summary).toEqual({
        autoCount: 3,
        manualCount: 0,
        discardedCount: 3,
        pendingCount: 1
      });
      const autoSignatures = prepared.value.transactions
        .filter((row) => row.classification === 'auto')
        .map((row) => `${row.householdLabel}:${row.monthsCount}:${row.amountSen}:${row.matchReason}`)
        .sort();
      expect(autoSignatures).toEqual([
        '10:3:60010000:unique-code',
        '17B:2:40017200:unique-code',
        '6A:1:20006100:unique-code'
      ]);
      expect(prepared.value.payload.rows.some((row) => row.amount_sen === 500_000_000)).toBe(false);
      expect(prepared.value.payload.rows.some((row) => row.amount_sen === 7_550_000)).toBe(false);
      expect(prepared.value.payload.rows.some((row) => row.amount_sen === 1_500_000)).toBe(false);
      expect(prepared.value.transactions.filter((row) => row.classification === 'discarded').map((row) => row.amountSen).sort((a, b) => a - b))
        .toEqual([1_500_000, 7_550_000, 500_000_000]);

      const incomeBefore = await cashIncomeSen(api, cookie, currentBookMonth);
      const importResponse = await api.request('/bank-imports', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify(prepared.value.payload)
      });
      expect(importResponse.status).toBe(201);
      expect(await importResponse.json()).toMatchObject({
        auto_count: 3,
        manual_count: 0,
        duplicate_count: 0,
        pending_count: 1,
        discarded_count: 3
      });
      const incomeAfter = await cashIncomeSen(api, cookie, currentBookMonth);
      expect(incomeAfter - incomeBefore).toBe(120_033_300);

      const matchRows = database.db.select().from(bankTxMatches).all();
      expect(matchRows.some((row) => row.amountSen === 500_000_000)).toBe(false);
      expect(matchRows.some((row) => row.amountSen === 7_550_000)).toBe(false);
      expect(matchRows.some((row) => row.amountSen === 1_500_000)).toBe(false);

      expectDemoPrivacyRowsAbsent(database);

      const duplicateResponse = await api.request('/bank-imports', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify(prepared.value.payload)
      });
      expect(duplicateResponse.status).toBe(200);
      expect(await duplicateResponse.json()).toMatchObject({
        auto_count: 0,
        manual_count: 0,
        duplicate_count: 3,
        pending_count: 1,
        discarded_count: 3
      });
    } finally {
      database.close();
    }
  }, 45000);
});

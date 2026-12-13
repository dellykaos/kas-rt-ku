import { createHash, randomBytes } from 'node:crypto';
import { lstatSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import argon2 from 'argon2';
import { eq } from 'drizzle-orm';
import { createApi } from '../src/server/app.js';
import { createDatabase } from '../src/server/db/index.js';
import {
  accounts,
  bankImports,
  bankTxMatches,
  cashBookSettings,
  cashTransactions,
  householdStatusChanges,
  households,
  paymentAllocations,
  payments,
  senderAliases,
  sessions,
  settings,
  users,
  waReminders
} from '../src/server/db/schema.js';
import { bookMonth } from '../src/shared/domain.js';
import { demoCashExpenses, demoOtherIncome, demoTransfer } from './demo-data/cash-expenses.js';
import { demoHouseholds, type DemoHousehold } from './demo-data/households.js';
import { buildDemoMutasiCsv } from './demo-data/mutasi-bca.js';

export const demoPassphrases = {
  bendahara: 'demo-kasrt',
  rt: 'demo-rt',
  viewer: 'demo-viewer'
} as const;
export const demoPassphrase = demoPassphrases.bendahara;
const monthlyFeeSen = 20_000_000;
const billingOpenDay = 25;
const bookCutoffDay = 24;

type EnvWithDbPath = {
  DB_PATH?: string;
};

export type SeedDemoCliArgs = {
  dbPath: string;
  force: boolean;
};

export type SeedDemoOptions = {
  dbPath: string;
  force?: boolean;
  now?: Date;
};

export type SeedDemoSummary = {
  householdCount: number;
  paymentCount: number;
  expenseCount: number;
  reminderCount: number;
  mutasiCsvPath: string;
};

export function parseSeedDemoArgs(args: readonly string[], env: EnvWithDbPath = process.env): SeedDemoCliArgs {
  let dbPath: string | null = null;
  let force = false;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--') {
      continue;
    }
    if (arg === '--force') {
      force = true;
      continue;
    }
    if (arg === '--db') {
      const value = args[index + 1];
      if (!value || value.startsWith('--')) {
        throw new Error('--db wajib diisi dengan path database demo.');
      }
      dbPath = value;
      index += 1;
      continue;
    }
    if (arg.startsWith('--db=')) {
      dbPath = arg.slice('--db='.length);
      continue;
    }
    throw new Error(`Argumen tidak dikenal: ${arg}.`);
  }

  if (!dbPath) {
    throw new Error('--db wajib diisi; seed demo sengaja tidak membaca fallback DB_PATH.');
  }
  const resolved = resolve(dbPath);
  assertSafeSeedTarget(resolved, env);
  return { dbPath: resolved, force };
}

export function assertSafeSeedTarget(dbPath: string, env: EnvWithDbPath = process.env): void {
  const normalized = normalizePathForComparison(dbPath);
  const lowercaseNormalized = canonicalPathForComparison(normalized).toLowerCase();
  if (lowercaseNormalized === '/data/kas-rt.db' || lowercaseNormalized.endsWith('/data/kas-rt.db')) {
    throw new Error('Seed demo menolak path production data/kas-rt.db walaupun --force diberikan.');
  }
  if (env.DB_PATH) {
    const normalizedDbPath = normalizePathForComparison(resolve(env.DB_PATH));
    if (
      canonicalPathForComparison(normalizedDbPath) === canonicalPathForComparison(normalized) ||
      isSameExistingFile(normalized, normalizedDbPath)
    ) {
      throw new Error('Seed demo menolak path yang sama dengan DB_PATH walaupun --force diberikan.');
    }
  }
}

function normalizePathForComparison(path: string): string {
  return resolve(path).replace(/\\/g, '/');
}

function canonicalPathForComparison(path: string, seenSymlinks: readonly string[] = []): string {
  const normalized = normalizePathForComparison(path);
  try {
    return normalizePathForComparison(realpathSync(normalized));
  } catch {
    const linkStat = lstatIfExists(normalized);
    if (linkStat?.isSymbolicLink() && !seenSymlinks.includes(normalized)) {
      const linkTarget = readlinkSync(normalized);
      return canonicalPathForComparison(
        resolve(dirname(normalized), linkTarget),
        [...seenSymlinks, normalized]
      );
    }
    const parent = dirname(normalized);
    try {
      return normalizePathForComparison(join(realpathSync(parent), basename(normalized)));
    } catch {
      return normalized;
    }
  }
}

function isSameExistingFile(firstPath: string, secondPath: string): boolean {
  const first = statIfExists(firstPath);
  const second = statIfExists(secondPath);
  return first !== undefined && second !== undefined && first.dev === second.dev && first.ino !== 0 && first.ino === second.ino;
}

function statIfExists(path: string): ReturnType<typeof statSync> | undefined {
  try {
    return statSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return undefined;
    }
    throw error;
  }
}

function lstatIfExists(path: string): ReturnType<typeof lstatSync> | undefined {
  try {
    return lstatSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return undefined;
    }
    throw error;
  }
}

function sameFileIdentity(firstPath: string, secondPath: string): boolean {
  return canonicalPathForComparison(firstPath).toLowerCase() === canonicalPathForComparison(secondPath).toLowerCase()
    || isSameExistingFile(firstPath, secondPath);
}

function pathInside(parentPath: string, childPath: string): boolean {
  const parent = canonicalPathForComparison(parentPath).toLowerCase();
  const child = canonicalPathForComparison(childPath).toLowerCase();
  return child === parent || child.startsWith(`${parent}/`);
}

function demoMutasiCsvPath(dbPath: string): string {
  return join(dirname(resolve(dbPath)), 'mutasi-bca-demo.csv');
}

function assertSafeDemoMutasiCsvPath(csvPath: string): void {
  if (pathInside('/data', csvPath)) {
    throw new Error('Seed demo menolak menulis CSV mutasi ke direktori production /data.');
  }
  const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
  if (pathInside(repoRoot, csvPath) && !pathInside(join(repoRoot, 'data'), csvPath)) {
    throw new Error('Seed demo menolak menulis CSV mutasi ke dalam tree repo di luar data/ yang di-gitignore.');
  }
}

function assertSafeDemoMutasiCsvDestination(csvPath: string, dbPath: string, env: EnvWithDbPath): void {
  if (sameFileIdentity(csvPath, dbPath)) {
    throw new Error('Seed demo menolak path CSV yang sama dengan database target atau DB_PATH.');
  }
  if (env.DB_PATH && sameFileIdentity(csvPath, resolve(env.DB_PATH))) {
    throw new Error('Seed demo menolak path CSV yang sama dengan database target atau DB_PATH.');
  }
  const destinationStat = lstatIfExists(csvPath);
  if (destinationStat?.isSymbolicLink() || (destinationStat?.isFile() && destinationStat.nlink > 1)) {
    throw new Error('Seed demo menolak menulis CSV mutasi ke destination symlink atau hardlink.');
  }
  if (destinationStat && !destinationStat.isFile()) {
    throw new Error('Seed demo menolak menulis CSV mutasi karena destination bukan file reguler.');
  }
}

function writeDemoMutasiCsvAtomic(csvPath: string, csv: string): void {
  const tempPath = join(
    dirname(csvPath),
    `.${basename(csvPath)}.${process.pid}.${randomBytes(8).toString('hex')}.tmp`
  );
  try {
    writeFileSync(tempPath, csv, { encoding: 'utf8', flag: 'wx' });
    renameSync(tempPath, csvPath);
  } catch (error) {
    rmSync(tempPath, { force: true });
    throw error;
  }
}

type Api = ReturnType<typeof createApi>;

type JsonOptions = {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: unknown;
  cookie?: string;
  expected?: number[];
};

async function apiJson<T>(api: Api, path: string, options: JsonOptions = {}): Promise<T> {
  const method = options.method ?? 'GET';
  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers['content-type'] = 'application/json';
  }
  if (options.cookie) {
    headers.cookie = options.cookie;
  }
  const response = await api.request(path, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body)
  });
  const text = await response.text();
  const expected = options.expected ?? [200];
  if (!expected.includes(response.status)) {
    throw new Error(`${method} ${path} gagal (${response.status}): ${text}`);
  }
  return (text ? JSON.parse(text) : null) as T;
}

function cookieFrom(response: Response): string {
  const cookie = (response.headers.get('set-cookie') ?? '').split(';')[0];
  if (!cookie) {
    throw new Error('Cookie sesi setup tidak ditemukan.');
  }
  return cookie;
}

class SeedClock {
  private current: Date;

  constructor(initial: Date) {
    this.current = new Date(initial.getTime());
  }

  now(): Date {
    return new Date(this.current.getTime());
  }

  set(date: Date): void {
    this.current = new Date(date.getTime());
  }
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function monthOf(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}`;
}

function addMonths(month: string, delta: number): string {
  const [year, monthNumber] = month.split('-').map(Number);
  const date = new Date(year, monthNumber - 1 + delta, 1);
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}`;
}

function daysInMonth(month: string): number {
  const [year, monthNumber] = month.split('-').map(Number);
  return new Date(year, monthNumber, 0).getDate();
}

function dateInMonth(month: string, day: number): string {
  return `${month}-${pad2(Math.min(day, daysInMonth(month)))}`;
}

function operationDate(month: string, preferredDay: number, seedNow: Date): string {
  if (month === monthOf(seedNow)) {
    return dateInMonth(month, Math.max(1, Math.min(preferredDay, seedNow.getDate())));
  }
  return dateInMonth(month, preferredDay);
}

function dateDaysAgo(seedNow: Date, days: number): Date {
  const date = new Date(seedNow.getTime());
  date.setDate(date.getDate() - days);
  return date;
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function nonEmptyCount(db: ReturnType<typeof createDatabase>['db']): number {
  return db.select().from(users).all().length
    + db.select().from(households).all().length
    + db.select().from(payments).all().length
    + db.select().from(cashTransactions).all().length;
}

function clearDomainData(db: ReturnType<typeof createDatabase>['db']): void {
  db.transaction((tx) => {
    tx.delete(bankTxMatches).run();
    tx.delete(bankImports).run();
    tx.delete(senderAliases).run();
    tx.delete(waReminders).run();
    tx.delete(paymentAllocations).run();
    tx.delete(payments).run();
    tx.delete(householdStatusChanges).run();
    tx.delete(households).run();
    tx.delete(cashTransactions).run();
    tx.update(cashBookSettings).set({
      cashOpeningMonth: null,
      confirmedAt: null,
      confirmedBy: null
    }).where(eq(cashBookSettings.id, 'singleton')).run();
    tx.update(accounts).set({ openingBalanceSen: 0 }).run();
    tx.delete(sessions).run();
    tx.delete(users).run();
  });
}

type TransferSpec = {
  monthIndex: number;
  monthsCount: number;
};

function paymentMonthIndexes(household: DemoHousehold): { transfer: TransferSpec[]; cash: TransferSpec[] } {
  const monthly: TransferSpec[] = [0, 1, 2, 3].map((monthIndex) => ({ monthIndex, monthsCount: 1 }));
  switch (household.paymentPattern) {
    case 'lunas':
      return { transfer: monthly, cash: [] };
    case 'cicilan': {
      const installmentPayments = Math.min(household.openingArrearsMonths, 2);
      return {
        transfer: monthly.map((row) => row.monthIndex < installmentPayments
          ? { ...row, monthsCount: 2 }
          : row),
        cash: []
      };
    }
    case 'telat1':
      return { transfer: monthly.filter((row) => row.monthIndex !== 2), cash: [] };
    case 'telat2':
      return { transfer: monthly.filter((row) => row.monthIndex === 0 || row.monthIndex === 3), cash: [] };
    case 'muka2':
      return {
        transfer: [
          ...monthly.filter((row) => row.monthIndex < 3),
          { monthIndex: 3, monthsCount: 2 }
        ],
        cash: []
      };
    case 'muka3':
      return {
        transfer: [
          ...monthly.filter((row) => row.monthIndex < 3),
          { monthIndex: 3, monthsCount: 3 }
        ],
        cash: []
      };
    case 'cash':
      return { transfer: [], cash: monthly };
    case 'tidak-bayar':
      return { transfer: [], cash: [] };
  }
}

export async function runSeedDemo(options: SeedDemoOptions): Promise<SeedDemoSummary> {
  const force = options.force ?? false;
  const dbPath = resolve(options.dbPath);
  assertSafeSeedTarget(dbPath, process.env);
  const mutasiCsvPath = demoMutasiCsvPath(dbPath);
  assertSafeDemoMutasiCsvPath(mutasiCsvPath);
  assertSafeDemoMutasiCsvDestination(mutasiCsvPath, dbPath, process.env);
  const database = createDatabase(dbPath);
  try {
    const db = database.db;
    const hasDomainData = nonEmptyCount(db) > 0;
    if (hasDomainData && !force) {
      throw new Error('Database target tidak kosong. Gunakan --force hanya untuk database demo yang boleh di-seed ulang.');
    }
    if (hasDomainData && force) {
      clearDomainData(db);
    }

    const seedNow = options.now ?? new Date();
    const clock = new SeedClock(seedNow);
    const api = createApi(db, { now: () => clock.now() });
    const setupResponse = await api.request('/auth/setup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ passphrase: demoPassphrase })
    });
    const setupText = await setupResponse.text();
    if (setupResponse.status !== 200) {
      throw new Error(`POST /auth/setup gagal (${setupResponse.status}): ${setupText}`);
    }
    const cookie = cookieFrom(setupResponse);
    const seedUserTime = seedNow.toISOString();
    for (const user of [
      { username: 'rt.demo', displayName: 'RT Contoh (Demo)', role: 'rt' as const, passphrase: demoPassphrases.rt },
      { username: 'viewer.demo', displayName: 'Viewer Contoh (Demo)', role: 'viewer' as const, passphrase: demoPassphrases.viewer }
    ]) {
      db.insert(users).values({
        username: user.username,
        displayName: user.displayName,
        role: user.role,
        isActive: true,
        authVersion: 1,
        passphraseHash: await argon2.hash(user.passphrase, { type: argon2.argon2id }),
        createdAt: seedUserTime
      }).run();
    }

    await apiJson(api, '/settings', {
      method: 'PUT',
      cookie,
      body: {
        billing_open_day: billingOpenDay,
        due_day: 5,
        book_cutoff_day: bookCutoffDay,
        monthly_fee_sen: monthlyFeeSen,
        bca_account_no: '1234567890',
        bca_account_name: 'BENDAHARA CONTOH',
        treasurer_name: 'Bendahara Contoh (Demo)',
        deputy_name: 'Wakil Bendahara Contoh (Demo)'
      }
    });

    const openingMonth = addMonths(monthOf(seedNow), -3);
    const monthSequence = [0, 1, 2, 3].map((offset) => addMonths(openingMonth, offset));
    const householdIds = new Map<string, number>();
    for (const household of demoHouseholds) {
      const created = await apiJson<{ id: number }>(api, '/households', {
        method: 'POST',
        cookie,
        expected: [201],
        body: {
          house_number: household.houseNumber,
          house_letter: household.houseLetter,
          head_name: household.headName,
          wa_phone: household.waPhone,
          billing_start_month: openingMonth,
          opening_arrears_months: household.openingArrearsMonths
        }
      });
      householdIds.set(household.label, created.id);
      if (household.status !== 'dihuni') {
        await apiJson(api, `/households/${created.id}/status-changes`, {
          method: 'POST',
          cookie,
          expected: [201],
          body: {
            status: household.status,
            effective_month: openingMonth
          }
        });
      }
    }

    await apiJson(api, '/cash-opening/confirm', {
      method: 'POST',
      cookie,
      expected: [201],
      body: {
        month: openingMonth,
        balances: {
          bca: 750_000_000,
          cash: 150_000_000
        }
      }
    });

    const rowsByMonth = new Map<string, Array<Record<string, unknown>>>();
    let paymentCount = 0;
    for (const household of demoHouseholds) {
      const householdId = householdIds.get(household.label);
      if (!householdId) {
        throw new Error(`ID kavling ${household.label} tidak ditemukan setelah dibuat.`);
      }
      for (const payment of paymentMonthIndexes(household).transfer) {
        const month = monthSequence[payment.monthIndex];
        const paidOn = operationDate(month, 3 + payment.monthIndex * 2, seedNow);
        const amountSen = payment.monthsCount * monthlyFeeSen + household.uniqueCode * 100;
        const row = {
          dedupe_key: sha256Hex(`demo|${household.label}|${paidOn}|${payment.monthsCount}`),
          tx_date: paidOn,
          amount_sen: amountSen,
          book_month: bookMonth(paidOn, { billingOpenDay, bookCutoffDay }),
          classification: 'auto',
          match_reason: 'unique-code',
          household_id: householdId,
          months_count: payment.monthsCount
        };
        const rows = rowsByMonth.get(month) ?? [];
        rows.push(row);
        rowsByMonth.set(month, rows);
        paymentCount += 1;
      }
    }

    for (const month of monthSequence) {
      const rows = rowsByMonth.get(month) ?? [];
      if (rows.length === 0) {
        continue;
      }
      clock.set(new Date(`${month}-15T12:00:00`));
      await apiJson(api, '/bank-imports', {
        method: 'POST',
        cookie,
        expected: [200, 201],
        body: {
          rows,
          pending_count: 0,
          discarded_count: 0
        }
      });
    }

    for (const household of demoHouseholds) {
      const householdId = householdIds.get(household.label) as number;
      for (const payment of paymentMonthIndexes(household).cash) {
        const month = monthSequence[payment.monthIndex];
        const paidOn = operationDate(month, 4 + payment.monthIndex * 2, seedNow);
        clock.set(new Date(`${paidOn}T12:00:00`));
        await apiJson(api, '/payments', {
          method: 'POST',
          cookie,
          expected: [201],
          body: {
            household_id: householdId,
            paid_on: paidOn,
            months_count: payment.monthsCount,
            method: 'cash',
            account_id: 'cash',
            idempotency_key: `demo-cash-${household.label}-${month}`
          }
        });
        paymentCount += 1;
      }
    }

    const categories = await apiJson<Array<{ id: number; name: string }>>(api, '/expense-categories', { cookie });
    const categoryIds = new Map(categories.map((row) => [row.name, row.id]));
    for (const expense of demoCashExpenses) {
      const month = addMonths(openingMonth, expense.monthOffset);
      const txDate = operationDate(month, expense.day, seedNow);
      const categoryId = categoryIds.get(expense.categoryName);
      if (!categoryId) {
        throw new Error(`Kategori demo tidak ditemukan: ${expense.categoryName}.`);
      }
      clock.set(new Date(`${txDate}T12:00:00`));
      await apiJson(api, '/cash-transactions', {
        method: 'POST',
        cookie,
        expected: [201],
        body: {
          txDate,
          kind: 'expense',
          accountId: expense.accountId,
          categoryId,
          description: expense.description,
          amountSen: expense.amountSen,
          period: bookMonth(txDate, { billingOpenDay, bookCutoffDay }),
          idempotencyKey: `demo-expense-${expense.monthOffset}-${expense.day}-${expense.categoryName}`
        }
      });
    }

    const incomeMonth = addMonths(openingMonth, demoOtherIncome.monthOffset);
    const incomeDate = operationDate(incomeMonth, demoOtherIncome.day, seedNow);
    clock.set(new Date(`${incomeDate}T12:00:00`));
    await apiJson(api, '/cash-transactions', {
      method: 'POST',
      cookie,
      expected: [201],
      body: {
        txDate: incomeDate,
        kind: 'other_income',
        accountId: demoOtherIncome.accountId,
        categoryId: null,
        description: demoOtherIncome.description,
        amountSen: demoOtherIncome.amountSen,
        period: bookMonth(incomeDate, { billingOpenDay, bookCutoffDay }),
        idempotencyKey: 'demo-other-income-1'
      }
    });

    const transferMonth = addMonths(openingMonth, demoTransfer.monthOffset);
    const transferDate = operationDate(transferMonth, demoTransfer.day, seedNow);
    clock.set(new Date(`${transferDate}T12:00:00`));
    await apiJson(api, '/cash-transactions', {
      method: 'POST',
      cookie,
      expected: [201],
      body: {
        txDate: transferDate,
        kind: 'transfer',
        accountId: demoTransfer.fromAccountId,
        transferToAccountId: demoTransfer.toAccountId,
        categoryId: null,
        description: demoTransfer.description,
        amountSen: demoTransfer.amountSen,
        period: bookMonth(transferDate, { billingOpenDay, bookCutoffDay }),
        idempotencyKey: 'demo-transfer-1'
      }
    });

    const reminderLabels = ['3', '6B', '9', '11', '16', '17A', '20', '21'];
    let reminderCount = 0;
    for (const [index, label] of reminderLabels.entries()) {
      const householdId = householdIds.get(label);
      if (!householdId) {
        throw new Error(`Kavling pengingat demo tidak ditemukan: ${label}.`);
      }
      clock.set(dateDaysAgo(seedNow, 18 - index * 2));
      const kind = index % 3 === 2 ? 'bukti' : 'reminder';
      await apiJson(api, `/households/${householdId}/reminders`, {
        method: 'POST',
        cookie,
        expected: [201],
        body: {
          kind,
          message: kind === 'reminder'
            ? `Pengingat demo untuk kavling ${label}: mohon melengkapi iuran yang masih terbuka.`
            : `Catatan bukti demo untuk kavling ${label}: penghuni menyatakan sudah transfer.`
        }
      });
      reminderCount += 1;
    }

    const existingDemoMode = db.select().from(settings).where(eq(settings.key, 'demo_mode')).get();
    if (existingDemoMode) {
      db.update(settings).set({ value: '1' }).where(eq(settings.key, 'demo_mode')).run();
    } else {
      db.insert(settings).values({ key: 'demo_mode', value: '1' }).run();
    }

    writeDemoMutasiCsvAtomic(mutasiCsvPath, buildDemoMutasiCsv(seedNow));

    return {
      householdCount: demoHouseholds.length,
      paymentCount,
      expenseCount: demoCashExpenses.length,
      reminderCount,
      mutasiCsvPath
    };
  } finally {
    database.close();
  }
}

async function main(): Promise<void> {
  try {
    const args = parseSeedDemoArgs(process.argv.slice(2));
    const summary = await runSeedDemo(args);
    console.log(`Seed demo selesai di ${args.dbPath}: ${summary.householdCount} kavling, ${summary.paymentCount} pembayaran, ${summary.expenseCount} pengeluaran, ${summary.reminderCount} catatan WA.`);
    console.log(`CSV mutasi demo: ${summary.mutasiCsvPath}`);
    console.log(`Passphrase demo: bendahara=${demoPassphrases.bendahara}, rt.demo=${demoPassphrases.rt}, viewer.demo=${demoPassphrases.viewer}`);
  } catch (error) {
    console.error(`Seed demo gagal: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : '';
if (invokedPath === fileURLToPath(import.meta.url)) {
  void main();
}

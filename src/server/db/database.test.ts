import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as schema from './schema.js';
import { accounts, cashBookSettings, expenseCategories, households, paymentAllocations, payments, settings, users } from './schema.js';
import { readCashOpening } from '../cash-book.js';
import { createDatabase } from './index.js';
import { openingArrearsMonthsFor } from './households.js';

describe('database foundation', () => {
  it('membuat tabel fondasi dan seed settings serta akun', () => {
    const { db, close } = createDatabase(':memory:');

    expect(db.select().from(users).all()).toHaveLength(0);

    const settingsRows = db.select().from(settings).all();
    const byKey = Object.fromEntries(settingsRows.map((row) => [row.key, row.value]));
    expect(byKey).toMatchObject({
      billing_open_day: '25',
      due_day: '5',
      book_cutoff_day: '24',
      monthly_fee_sen: '20000000'
    });
    expect(byKey).toHaveProperty('bca_account_no');
    expect(byKey).toHaveProperty('bca_account_name');
    expect(byKey).toHaveProperty('treasurer_name');
    expect(byKey).toHaveProperty('deputy_name');
    expect(byKey).toHaveProperty('wa_reminder_template');

    const accountRows = db.select().from(accounts).all();
    expect(accountRows.map((row) => row.id).sort()).toEqual(['bca', 'cash']);
    expect(accountRows.every((row) => row.openingBalanceSen === 0)).toBe(true);

    close();
  });


  it('menolak baris cash_book_settings kedua di level database', () => {
    const { db, close } = createDatabase(':memory:');
    expect(() => db.insert(cashBookSettings).values({
      id: 'bukan-singleton',
      cashOpeningMonth: null,
      confirmedAt: null,
      confirmedBy: null
    }).run()).toThrow();
    close();
  });

  it('menyediakan query saldo awal tunggakan untuk alokasi S1', () => {
    const { db, close } = createDatabase(':memory:');
    const household = db.insert(households).values({
      houseNumber: 6,
      houseLetter: 'A',
      label: '6A',
      uniqueCode: 61,
      headName: 'Kepala Fiktif',
      waPhone: null,
      billingStartMonth: '2026-09',
      openingArrearsMonths: 2,
      createdAt: new Date().toISOString()
    }).returning().get();

    expect(openingArrearsMonthsFor(db, household.id)).toBe(2);
    expect(() => openingArrearsMonthsFor(db, 999)).toThrow('Kavling tidak ditemukan.');
    close();
  });


  it('menaikkan template default lama dan legacy ke default baru, tetapi mempertahankan template kustom', () => {
    const directory = mkdtempSync(join(tmpdir(), 'kasrt-db-'));
    const dbPath = join(directory, 'kas-rt.db');
    const legacyTemplate = 'Assalamu’alaikum Bapak/Ibu, ini pengingat iuran kas RT bulan {bulan} sebesar {nominal}. Terima kasih.';
    const previousDefaultTemplate = [
      "Assalamu'alaikum Bapak/Ibu {nama} (kavling {kavling}),",
      '',
      '{rincian}',
      '',
      'Total tagihan {total}. Mohon transfer {nominal_transfer} ke rekening BCA {rekening} a.n. {atas_nama} sebelum {jatuh_tempo}. Nominal transfer sengaja diberi kode unik agar mudah dicocokkan. Terima kasih.'
    ].join('\n');
    const newDefaultTemplate = [
      "Assalamu'alaikum Bapak/Ibu {nama} (kavling {kavling}),",
      '',
      '{rincian}',
      '',
      'Total tagihan {total}. Mohon transfer {nominal_transfer} ke rekening BCA {rekening} a.n. {atas_nama} {batas_transfer}. Nominal transfer sengaja diberi kode unik agar mudah dicocokkan. Terima kasih.'
    ].join('\n');
    const templateValue = (database: ReturnType<typeof createDatabase>) => database.db.select().from(settings).all()
      .find((row) => row.key === 'wa_reminder_template')?.value;

    try {
      const first = createDatabase(dbPath);
      first.db.update(settings).set({ value: previousDefaultTemplate }).where(eq(settings.key, 'wa_reminder_template')).run();
      first.close();

      const upgradedFromDefault = createDatabase(dbPath);
      expect(templateValue(upgradedFromDefault)).toBe(newDefaultTemplate);
      upgradedFromDefault.db.update(settings).set({ value: legacyTemplate }).where(eq(settings.key, 'wa_reminder_template')).run();
      upgradedFromDefault.close();

      const upgradedFromLegacy = createDatabase(dbPath);
      expect(templateValue(upgradedFromLegacy)).toBe(newDefaultTemplate);
      upgradedFromLegacy.db.update(settings).set({ value: 'Template kustom fiktif {nama}' }).where(eq(settings.key, 'wa_reminder_template')).run();
      upgradedFromLegacy.close();

      const reopened = createDatabase(dbPath);
      expect(templateValue(reopened)).toBe('Template kustom fiktif {nama}');
      reopened.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });


  it('menegakkan CHECK role/is_active dan index username case-insensitive', () => {
    const { db, close } = createDatabase(':memory:');
    const base = {
      username: 'bendahara',
      passphraseHash: 'hash',
      displayName: 'Bendahara',
      role: 'bendahara' as const,
      isActive: true,
      authVersion: 1,
      createdAt: new Date().toISOString()
    };
    db.insert(users).values(base).run();
    expect(() => db.insert(users).values({ ...base, username: 'BENDAHARA' }).run()).toThrow();
    expect(() => db.insert(users).values({ ...base, username: 'lain', role: 'admin' as never }).run()).toThrow();
    close();
  });

  it('menyediakan tabel riwayat additive tanpa kolom uang, tanggal bayar, metode, akun, narasi, atau hardship', () => {
    const { sqlite, close } = createDatabase(':memory:');
    const tables = sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('household_import_batches', 'household_monthly_history') ORDER BY name").all() as { name: string }[];
    expect(tables.map((row) => row.name)).toEqual(['household_import_batches', 'household_monthly_history']);
    const columns = sqlite.prepare("PRAGMA table_info(household_monthly_history)").all() as { name: string }[];
    expect(columns.map((row) => row.name)).toEqual(['id', 'household_id', 'bill_month', 'semantic_status', 'batch_id', 'provenance_ref', 'created_at']);
    expect(JSON.stringify(columns).toLowerCase()).not.toMatch(/amount|paid_on|method|account|note|hardship/);
    const unique = sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'household_monthly_history_household_month_unique'").get();
    expect(unique).toBeTruthy();
    close();
  });

  it('preflight menolak migrasi bila username case-insensitive bertabrakan tanpa mengubah data', () => {
    const directory = mkdtempSync(join(tmpdir(), 'kasrt-user-preflight-'));
    try {
      const dbPath = join(directory, 'collision.db');
      const sqlite = new Database(dbPath);
      sqlite.exec(`CREATE TABLE users (
        id integer PRIMARY KEY AUTOINCREMENT,
        username text NOT NULL UNIQUE,
        passphrase_hash text NOT NULL,
        created_at text NOT NULL
      )`);
      const now = new Date().toISOString();
      sqlite.prepare('INSERT INTO users (username, passphrase_hash, created_at) VALUES (?, ?, ?)').run('bendahara', 'hash1', now);
      sqlite.prepare('INSERT INTO users (username, passphrase_hash, created_at) VALUES (?, ?, ?)').run('BENDAHARA', 'hash2', now);
      sqlite.close();

      expect(() => createDatabase(dbPath)).toThrow(/username case-insensitive bertabrakan/);
      const verify = new Database(dbPath, { readonly: true });
      const columns = verify.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>;
      expect(columns.map((row) => row.name)).toEqual(['id', 'username', 'passphrase_hash', 'created_at']);
      expect(verify.prepare('SELECT count(*) AS count FROM users').get()).toEqual({ count: 2 });
      verify.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

});

describe('migrasi kas dari database M2', () => {
  it('mempertahankan payments, alokasi, dan akun lama sambil membiarkan cash opening unconfigured', () => {
    const tempRoot = mkdtempSync(join(tmpdir(), 'kasrt-migration-test-'));
    try {
      const oldMigrations = join(tempRoot, 'old-migrations');
      mkdirSync(join(oldMigrations, 'meta'), { recursive: true });
      for (const file of [
        '0000_lean_lila_cheney.sql',
        '0001_keen_speedball.sql',
        '0002_thin_dracula.sql',
        '0003_red_talon.sql',
        '0004_redundant_surge.sql'
      ]) {
        cpSync(join('./drizzle', file), join(oldMigrations, file));
      }
      const journal = JSON.parse(readFileSync('./drizzle/meta/_journal.json', 'utf8')) as { entries: unknown[] };
      journal.entries = journal.entries.slice(0, 5);
      writeFileSync(join(oldMigrations, 'meta', '_journal.json'), JSON.stringify(journal));

      const dbPath = join(tempRoot, 'fixture.db');
      const sqlite = new Database(dbPath);
      sqlite.pragma('foreign_keys = ON');
      const oldDb = drizzle(sqlite, { schema });
      migrate(oldDb, { migrationsFolder: oldMigrations });

      const now = new Date().toISOString();
      oldDb.insert(accounts).values([
        { id: 'bca', name: 'Rekening BCA', openingBalanceSen: 0, createdAt: now },
        { id: 'cash', name: 'Cash', openingBalanceSen: 0, createdAt: now }
      ]).run();
      sqlite.prepare('INSERT INTO users (username, passphrase_hash, created_at) VALUES (?, ?, ?)').run('bendahara', 'hash-fiktif', now);
      sqlite.prepare('INSERT INTO users (username, passphrase_hash, created_at) VALUES (?, ?, ?)').run('cadangan', 'hash-fiktif-2', now);
      const user = { id: Number((sqlite.prepare('SELECT id FROM users WHERE username = ?').get('bendahara') as { id: number } | undefined)?.id ?? 0) };
      const household = oldDb.insert(households).values({
        houseNumber: 6,
        houseLetter: 'A',
        label: '6A',
        uniqueCode: 61,
        headName: 'Kepala Fiktif',
        waPhone: null,
        billingStartMonth: '2025-01',
        openingArrearsMonths: 0,
        createdAt: now
      }).returning().get();
      const payment = oldDb.insert(payments).values({
        householdId: household.id,
        paidOn: '2025-11-05',
        monthsCount: 1,
        amountSen: 20_000_000,
        method: 'transfer',
        accountId: 'bca',
        entryKind: 'normal',
        reversesPaymentId: null,
        idempotencyKey: 'fixture-payment',
        recordedBy: user.id,
        createdAt: now
      }).returning().get();
      oldDb.insert(paymentAllocations).values({
        paymentId: payment.id,
        billMonth: '2025-11',
        amountSen: 20_000_000,
        isOpeningArrears: false
      }).run();
      sqlite.close();

      const migrated = createDatabase(dbPath);
      expect(migrated.db.select().from(payments).all()).toHaveLength(1);
      expect(migrated.db.select().from(paymentAllocations).all()).toHaveLength(1);
      expect(migrated.db.select().from(accounts).all()).toHaveLength(2);
      const opening = migrated.db.select().from(cashBookSettings).all();
      expect(opening).toHaveLength(1);
      expect(opening[0]).toMatchObject({
        cashOpeningMonth: null,
        confirmedAt: null,
        confirmedBy: null
      });
      expect(readCashOpening(migrated.db).status).toBe('unconfigured');
      const migratedUsers = migrated.db.select().from(users).all();
      expect(migratedUsers.find((row) => row.username === 'bendahara')).toMatchObject({ displayName: 'Bendahara', role: 'bendahara', isActive: true, authVersion: 1 });
      expect(migratedUsers.find((row) => row.username === 'cadangan')).toMatchObject({ displayName: 'cadangan', role: 'viewer', isActive: false, authVersion: 1 });
      expect(migrated.db.select().from(expenseCategories).all().map((row) => row.name)).toContain('Koreksi saldo');
      const historicalTables = migrated.sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'cash_report_%' ORDER BY name").all() as Array<{ name: string }>;
      expect(historicalTables.map((row) => row.name)).toEqual(['cash_report_detail_rows', 'cash_report_import_batches', 'cash_report_period_accounts', 'cash_report_periods', 'cash_report_rows']);
      expect(migrated.sqlite.prepare('SELECT count(*) AS count FROM cash_report_rows').get()).toEqual({ count: 0 });
      const backups = readdirSync(tempRoot).filter((name) => name.includes('.pre-migration-') && name.endsWith('.bak'));
      expect(backups).toHaveLength(1);
      const backup = new Database(join(tempRoot, backups[0]), { readonly: true });
      expect(backup.prepare('SELECT count(*) AS count FROM payments').get()).toEqual({ count: 1 });
      expect(backup.prepare("SELECT count(*) AS count FROM sqlite_master WHERE type = 'table' AND name LIKE 'cash_report_%'").get()).toEqual({ count: 0 });
      backup.close();
      migrated.close();

      const reopened = createDatabase(dbPath);
      expect(readdirSync(tempRoot).filter((name) => name.includes('.pre-migration-') && name.endsWith('.bak'))).toHaveLength(1);
      reopened.close();
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  });
});

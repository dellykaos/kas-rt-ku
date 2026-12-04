import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { dirname } from 'node:path';
import { mkdirSync } from 'node:fs';
import * as schema from './schema.js';
import { accounts, cashBookSettings, expenseCategories, settings } from './schema.js';

export type AppDatabase = BetterSQLite3Database<typeof schema>;

export const defaultSettings: Record<string, string> = {
  billing_open_day: '25',
  due_day: '5',
  book_cutoff_day: '24',
  monthly_fee_sen: '20000000',
  bca_account_no: '',
  bca_account_name: '',
  treasurer_name: '',
  deputy_name: '',
  wa_reminder_template: 'Assalamu’alaikum Bapak/Ibu, ini pengingat iuran kas RT bulan {bulan} sebesar {nominal}. Terima kasih.'
};

export function createDatabase(dbPath = process.env.DB_PATH ?? './data/kas-rt.db') {
  if (dbPath !== ':memory:') {
    mkdirSync(dirname(dbPath), { recursive: true });
  }
  const sqlite = new Database(dbPath);
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: './drizzle' });
  seed(db);
  return {
    db,
    sqlite,
    close: () => sqlite.close()
  };
}

function seed(db: AppDatabase) {
  const now = new Date().toISOString();
  for (const [key, value] of Object.entries(defaultSettings)) {
    db.insert(settings).values({ key, value }).onConflictDoNothing().run();
  }
  db.insert(accounts).values([
    { id: 'bca', name: 'Rekening BCA', openingBalanceSen: 0, createdAt: now },
    { id: 'cash', name: 'Cash', openingBalanceSen: 0, createdAt: now }
  ]).onConflictDoNothing().run();
  db.insert(cashBookSettings).values({
    id: 'singleton',
    cashOpeningMonth: null,
    confirmedAt: null,
    confirmedBy: null
  }).onConflictDoNothing().run();
  db.insert(expenseCategories).values([
    { name: 'Token listrik' },
    { name: 'Gaji security' },
    { name: 'Kebersihan lingkungan' },
    { name: 'Lain-lain' },
    { name: 'Koreksi saldo' }
  ]).onConflictDoNothing().run();
}

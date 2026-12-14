import Database from 'better-sqlite3';
import { and, eq } from 'drizzle-orm';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { dirname } from 'node:path';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import * as schema from './schema.js';
import { accounts, cashBookSettings, expenseCategories, settings } from './schema.js';

export type AppDatabase = BetterSQLite3Database<typeof schema>;

const legacyWaReminderTemplate = 'Assalamu’alaikum Bapak/Ibu, ini pengingat iuran kas RT bulan {bulan} sebesar {nominal}. Terima kasih.';

const previousDefaultWaReminderTemplate = [
  "Assalamu'alaikum Bapak/Ibu {nama} (kavling {kavling}),",
  '',
  '{rincian}',
  '',
  'Total tagihan {total}. Mohon transfer {nominal_transfer} ke rekening BCA {rekening} a.n. {atas_nama} sebelum {jatuh_tempo}. Nominal transfer sengaja diberi kode unik agar mudah dicocokkan. Terima kasih.'
].join('\n');

const defaultWaReminderTemplate = [
  "Assalamu'alaikum Bapak/Ibu {nama} (kavling {kavling}),",
  '',
  '{rincian}',
  '',
  'Total tagihan {total}. Mohon transfer {nominal_transfer} ke rekening BCA {rekening} a.n. {atas_nama} {batas_transfer}. Nominal transfer sengaja diberi kode unik agar mudah dicocokkan. Terima kasih.'
].join('\n');

export const defaultSettings: Record<string, string> = {
  billing_open_day: '25',
  due_day: '5',
  book_cutoff_day: '24',
  monthly_fee_sen: '20000000',
  bca_account_no: '',
  bca_account_name: '',
  treasurer_name: '',
  deputy_name: '',
  ketua_rt_name: '',
  report_kop_line_1: '',
  report_kop_line_2: '',
  report_kop_line_3: '',
  report_kop_line_4: '',
  report_title_name: '',
  wa_reminder_template: defaultWaReminderTemplate
};

export function createDatabase(dbPath = process.env.DB_PATH ?? './data/kas-rt.db') {
  if (dbPath !== ':memory:') {
    mkdirSync(dirname(dbPath), { recursive: true });
  }
  const sqlite = new Database(dbPath);
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');
  const db = drizzle(sqlite, { schema });
  preflightUserMigration(sqlite);
  backupBeforeMigration(sqlite, dbPath, './drizzle');
  migrate(db, { migrationsFolder: './drizzle' });
  seed(db);
  return {
    db,
    sqlite,
    close: () => sqlite.close()
  };
}


function preflightUserMigration(sqlite: Database.Database) {
  const usersTable = sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'users'").get();
  if (!usersTable) {
    return;
  }
  const columns = sqlite.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>;
  if (columns.some((column) => column.name === 'display_name')) {
    return;
  }
  const duplicates = sqlite.prepare(`
    SELECT lower(username) AS normalized, count(*) AS count
    FROM users
    GROUP BY lower(username)
    HAVING count(*) > 1
  `).all() as Array<{ normalized: string; count: number }>;
  if (duplicates.length > 0) {
    const labels = duplicates.map((row) => row.normalized).join(', ');
    throw new Error(`Migrasi users dibatalkan: username case-insensitive bertabrakan (${labels}). Perbaiki duplikat manual sebelum menjalankan aplikasi.`);
  }
}

function backupBeforeMigration(sqlite: Database.Database, dbPath: string, migrationsFolder: string) {
  if (dbPath === ':memory:' || !existsSync(dbPath) || statSync(dbPath).size === 0) {
    return;
  }
  const journal = JSON.parse(readFileSync(`${migrationsFolder}/meta/_journal.json`, 'utf8')) as {
    entries: Array<{ when: number }>;
  };
  const newestMigration = Math.max(...journal.entries.map((entry) => entry.when));
  let latestApplied = 0;
  try {
    const row = sqlite.prepare('SELECT created_at FROM __drizzle_migrations ORDER BY created_at DESC LIMIT 1').get() as
      { created_at: number } | undefined;
    latestApplied = Number(row?.created_at ?? 0);
  } catch {
    latestApplied = 0;
  }
  const tableCount = sqlite.prepare("SELECT count(*) AS count FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").get() as { count: number };
  if (tableCount.count === 0 || latestApplied >= newestMigration) {
    return;
  }

  const timestamp = new Date().toISOString().replace(/[:.]/g, '');
  const backupPath = `${dbPath}.pre-migration-${timestamp}.bak`;
  sqlite.exec(`VACUUM INTO '${backupPath.replace(/'/g, "''")}'`);
}

function seed(db: AppDatabase) {
  const now = new Date().toISOString();
  for (const [key, value] of Object.entries(defaultSettings)) {
    db.insert(settings).values({ key, value }).onConflictDoNothing().run();
  }
  for (const previousTemplate of [legacyWaReminderTemplate, previousDefaultWaReminderTemplate]) {
    db.update(settings)
      .set({ value: defaultWaReminderTemplate })
      .where(and(eq(settings.key, 'wa_reminder_template'), eq(settings.value, previousTemplate)))
      .run();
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

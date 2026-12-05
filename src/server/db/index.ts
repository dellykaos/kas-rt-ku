import Database from 'better-sqlite3';
import { and, eq } from 'drizzle-orm';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { dirname } from 'node:path';
import { mkdirSync } from 'node:fs';
import * as schema from './schema.js';
import { accounts, settings } from './schema.js';

export type AppDatabase = BetterSQLite3Database<typeof schema>;

const legacyWaReminderTemplate = 'Assalamu’alaikum Bapak/Ibu, ini pengingat iuran kas RT bulan {bulan} sebesar {nominal}. Terima kasih.';

const defaultWaReminderTemplate = [
  "Assalamu'alaikum Bapak/Ibu {nama} (kavling {kavling}),",
  '',
  '{rincian}',
  '',
  'Total tagihan {total}. Mohon transfer {nominal_transfer} ke rekening BCA {rekening} a.n. {atas_nama} sebelum {jatuh_tempo}. Nominal transfer sengaja diberi kode unik agar mudah dicocokkan. Terima kasih.'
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
  db.update(settings)
    .set({ value: defaultWaReminderTemplate })
    .where(and(eq(settings.key, 'wa_reminder_template'), eq(settings.value, legacyWaReminderTemplate)))
    .run();
  db.insert(accounts).values([
    { id: 'bca', name: 'Rekening BCA', openingBalanceSen: 0, createdAt: now },
    { id: 'cash', name: 'Cash', openingBalanceSen: 0, createdAt: now }
  ]).onConflictDoNothing().run();
}

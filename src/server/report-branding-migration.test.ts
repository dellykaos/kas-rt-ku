import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createDatabase, defaultSettings } from './db/index.js';

describe('migrasi branding laporan', () => {
  it('menaikkan database lama, menyimpan settings existing, dan menegakkan constraint logo', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kasrt-migration-'));
    try {
      const migrationsDir = join(dir, 'drizzle-before-0009');
      cpSync('drizzle', migrationsDir, { recursive: true });
      for (const migration of ['0009_grey_madripoor.sql', '0010_gorgeous_ezekiel_stane.sql']) {
        rmSync(join(migrationsDir, migration), { force: true });
      }
      const journalPath = join(migrationsDir, 'meta', '_journal.json');
      const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as { entries: Array<{ tag: string }> };
      journal.entries = journal.entries.filter((entry) => !['0009_grey_madripoor', '0010_gorgeous_ezekiel_stane'].includes(entry.tag));
      writeFileSync(journalPath, JSON.stringify(journal, null, 2));

      const dbPath = join(dir, 'kas-rt.db');
      const oldSqlite = new Database(dbPath);
      const oldDb = drizzle(oldSqlite);
      migrate(oldDb, { migrationsFolder: migrationsDir });
      oldSqlite.prepare("INSERT INTO settings (key, value) VALUES ('treasurer_name', 'Bendahara Lama'), ('monthly_fee_sen', '20000000')").run();
      oldSqlite.close();

      const database = createDatabase(dbPath);
      const columns = database.sqlite.prepare('PRAGMA table_info(report_assets)').all() as Array<{ name: string }>;
      expect(columns.map((column) => column.name)).toEqual(['slot', 'image', 'mime']);
      expect(database.sqlite.prepare("SELECT value FROM settings WHERE key = 'treasurer_name'").get()).toEqual({ value: 'Bendahara Lama' });
      for (const key of ['ketua_rt_name', 'report_kop_line_1', 'report_kop_line_2', 'report_kop_line_3', 'report_kop_line_4', 'report_title_name']) {
        expect(database.sqlite.prepare('SELECT value FROM settings WHERE key = ?').get(key)).toEqual({ value: defaultSettings[key] });
      }

      database.sqlite.prepare("INSERT INTO report_assets (slot, image, mime) VALUES ('logo_left', x'89504e47', 'image/png')").run();
      expect(() => database.sqlite.prepare("INSERT INTO report_assets (slot, image, mime) VALUES ('bad_slot', x'00', 'image/png')").run()).toThrow();
      expect(() => database.sqlite.prepare("INSERT INTO report_assets (slot, image, mime) VALUES ('logo_right', x'00', 'image/svg+xml')").run()).toThrow();
      database.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

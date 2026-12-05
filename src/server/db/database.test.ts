import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { accounts, households, settings, users } from './schema.js';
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


  it('menimpa template WA lama yang belum diubah, tetapi mempertahankan template kustom', async () => {
    const { mkdtempSync, rmSync } = await import('node:fs');
    const { join } = await import('node:path');
    const { tmpdir } = await import('node:os');
    const directory = mkdtempSync(join(tmpdir(), 'kasrt-db-'));
    const dbPath = join(directory, 'kas-rt.db');
    const oldTemplate = 'Assalamu’alaikum Bapak/Ibu, ini pengingat iuran kas RT bulan {bulan} sebesar {nominal}. Terima kasih.';

    const first = createDatabase(dbPath);
    first.db.update(settings).set({ value: oldTemplate }).where(eq(settings.key, 'wa_reminder_template')).run();
    first.close();
    const migrated = createDatabase(dbPath);
    const upgraded = migrated.db.select().from(settings).all().find((row) => row.key === 'wa_reminder_template')?.value ?? '';
    expect(upgraded).toContain('{rincian}');
    expect(upgraded).not.toContain('{bulan}');
    migrated.db.update(settings).set({ value: 'Template kustom fiktif {nama}' }).where(eq(settings.key, 'wa_reminder_template')).run();
    migrated.close();

    const reopened = createDatabase(dbPath);
    const custom = reopened.db.select().from(settings).all().find((row) => row.key === 'wa_reminder_template')?.value;
    expect(custom).toBe('Template kustom fiktif {nama}');
    reopened.close();
    rmSync(directory, { recursive: true, force: true });
  });

});
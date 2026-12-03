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

});
import { integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull()
});

export const users = sqliteTable('users', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  username: text('username').notNull().unique(),
  passphraseHash: text('passphrase_hash').notNull(),
  createdAt: text('created_at').notNull()
});

export const accounts = sqliteTable('accounts', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  openingBalanceSen: integer('opening_balance_sen').notNull().default(0),
  createdAt: text('created_at').notNull()
});


export const households = sqliteTable('households', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  houseNumber: integer('house_number').notNull(),
  houseLetter: text('house_letter').notNull().default(''),
  label: text('label').notNull().unique(),
  uniqueCode: integer('unique_code').notNull().unique(),
  headName: text('head_name').notNull(),
  waPhone: text('wa_phone'),
  billingStartMonth: text('billing_start_month').notNull(),
  openingArrearsMonths: integer('opening_arrears_months').notNull().default(0),
  createdAt: text('created_at').notNull()
});

export const householdStatusChanges = sqliteTable('household_status_changes', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  householdId: integer('household_id').notNull().references(() => households.id, { onDelete: 'cascade' }),
  status: text('status', { enum: ['dihuni', 'kosong', 'disita'] }).notNull(),
  effectiveMonth: text('effective_month').notNull()
}, (table) => [
  uniqueIndex('household_status_changes_household_month_unique').on(table.householdId, table.effectiveMonth)
]);

export const sessions = sqliteTable('sessions', {
  tokenHash: text('token_hash').primaryKey(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  expiresAt: text('expires_at').notNull(),
  createdAt: text('created_at').notNull()
});

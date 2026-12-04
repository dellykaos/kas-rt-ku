import { integer, sqliteTable, text, uniqueIndex, type AnySQLiteColumn } from 'drizzle-orm/sqlite-core';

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


export const payments = sqliteTable('payments', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  householdId: integer('household_id').notNull().references(() => households.id, { onDelete: 'restrict' }),
  paidOn: text('paid_on').notNull(),
  monthsCount: integer('months_count').notNull(),
  amountSen: integer('amount_sen').notNull(),
  method: text('method', { enum: ['transfer', 'cash'] }).notNull(),
  accountId: text('account_id').notNull().references(() => accounts.id, { onDelete: 'restrict' }),
  entryKind: text('entry_kind', { enum: ['normal', 'reversal'] }).notNull().default('normal'),
  reversesPaymentId: integer('reverses_payment_id').references((): AnySQLiteColumn => payments.id, { onDelete: 'restrict' }),
  idempotencyKey: text('idempotency_key'),
  recordedBy: integer('recorded_by').notNull().references(() => users.id, { onDelete: 'restrict' }),
  createdAt: text('created_at').notNull()
}, (table) => [
  uniqueIndex('payments_idempotency_key_unique').on(table.idempotencyKey),
  uniqueIndex('payments_reverses_payment_unique').on(table.reversesPaymentId)
]);

export const paymentAllocations = sqliteTable('payment_allocations', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  paymentId: integer('payment_id').notNull().references(() => payments.id, { onDelete: 'restrict' }),
  billMonth: text('bill_month').notNull(),
  amountSen: integer('amount_sen').notNull(),
  isOpeningArrears: integer('is_opening_arrears', { mode: 'boolean' }).notNull().default(false)
}, (table) => [
  uniqueIndex('payment_allocations_payment_month_unique').on(table.paymentId, table.billMonth)
]);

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

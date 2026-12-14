import { sql } from 'drizzle-orm';
import { blob, check, integer, sqliteTable, text, uniqueIndex, type AnySQLiteColumn } from 'drizzle-orm/sqlite-core';

export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull()
});

export const reportAssets = sqliteTable('report_assets', {
  slot: text('slot', { enum: ['logo_left', 'logo_right'] }).primaryKey(),
  image: blob('image', { mode: 'buffer' }).notNull(),
  mime: text('mime', { enum: ['image/png', 'image/jpeg', 'image/webp'] }).notNull()
}, (table) => [
  check('report_assets_slot_check', sql`${table.slot} IN ('logo_left', 'logo_right')`),
  check('report_assets_mime_check', sql`${table.mime} IN ('image/png', 'image/jpeg', 'image/webp')`)
]);

export const users = sqliteTable('users', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  username: text('username').notNull().unique(),
  passphraseHash: text('passphrase_hash').notNull(),
  displayName: text('display_name').notNull(),
  role: text('role', { enum: ['bendahara', 'rt', 'viewer'] }).notNull(),
  isActive: integer('is_active', { mode: 'boolean' }).notNull(),
  authVersion: integer('auth_version').notNull().default(1),
  createdAt: text('created_at').notNull()
}, (table) => [
  check('users_role_check', sql`${table.role} IN ('bendahara', 'rt', 'viewer')`),
  check('users_is_active_check', sql`${table.isActive} IN (0, 1)`),
  uniqueIndex('users_username_lower_unique').on(sql`lower(${table.username})`)
]);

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


export const cashBookSettings = sqliteTable('cash_book_settings', {
  id: text('id').primaryKey(),
  cashOpeningMonth: text('cash_opening_month'),
  confirmedAt: text('confirmed_at'),
  confirmedBy: integer('confirmed_by').references(() => users.id, { onDelete: 'restrict' })
}, (table) => [
  check('cash_book_settings_singleton_check', sql`${table.id} = 'singleton'`)
]);

export const expenseCategories = sqliteTable('expense_categories', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull()
}, (table) => [
  uniqueIndex('expense_categories_name_unique').on(table.name)
]);

export const cashTransactions = sqliteTable('cash_transactions', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  txDate: text('tx_date').notNull(),
  accountId: text('account_id').notNull().references(() => accounts.id, { onDelete: 'restrict' }),
  kind: text('kind', { enum: ['expense', 'other_income', 'transfer'] }).notNull(),
  categoryId: integer('category_id').references(() => expenseCategories.id, { onDelete: 'restrict' }),
  description: text('description').notNull(),
  amountSen: integer('amount_sen').notNull(),
  transferToAccountId: text('transfer_to_account_id').references(() => accounts.id, { onDelete: 'restrict' }),
  receiptImage: blob('receipt_image', { mode: 'buffer' }),
  receiptMime: text('receipt_mime'),
  entryKind: text('entry_kind', { enum: ['normal', 'reversal'] }).notNull().default('normal'),
  reversesTxId: integer('reverses_tx_id').references((): AnySQLiteColumn => cashTransactions.id, { onDelete: 'restrict' }),
  idempotencyKey: text('idempotency_key'),
  recordedBy: integer('recorded_by').notNull().references(() => users.id, { onDelete: 'restrict' }),
  createdAt: text('created_at').notNull()
}, (table) => [
  uniqueIndex('cash_transactions_idempotency_key_unique').on(table.idempotencyKey),
  uniqueIndex('cash_transactions_reverses_tx_unique').on(table.reversesTxId)
]);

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

export const householdImportBatches = sqliteTable('household_import_batches', {
  id: text('id').primaryKey(),
  contractVersion: integer('contract_version').notNull(),
  inputFingerprint: text('input_fingerprint').notNull(),
  targetFingerprint: text('target_fingerprint').notNull(),
  resultFingerprint: text('result_fingerprint').notNull(),
  manifestSha256: text('manifest_sha256').notNull(),
  payloadHash: text('payload_hash').notNull(),
  operatorLabel: text('operator_label').notNull(),
  insertedCount: integer('inserted_count').notNull(),
  excludedCount: integer('excluded_count').notNull(),
  createdAt: text('created_at').notNull()
});

export const householdMonthlyHistory = sqliteTable('household_monthly_history', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  householdId: integer('household_id').notNull().references(() => households.id, { onDelete: 'restrict' }),
  billMonth: text('bill_month').notNull(),
  semanticStatus: text('semantic_status', { enum: ['paid_historical', 'unpaid', 'vacant_not_billed', 'pre_occupancy_not_billed'] }).notNull(),
  batchId: text('batch_id').notNull().references(() => householdImportBatches.id, { onDelete: 'restrict' }),
  provenanceRef: text('provenance_ref').notNull(),
  createdAt: text('created_at').notNull()
}, (table) => [
  uniqueIndex('household_monthly_history_household_month_unique').on(table.householdId, table.billMonth),
  check('household_monthly_history_month_check', sql`${table.billMonth} GLOB '????-??'`)
]);

export const bankImports = sqliteTable('bank_imports', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  autoCount: integer('auto_count').notNull().default(0),
  manualCount: integer('manual_count').notNull().default(0),
  duplicateCount: integer('duplicate_count').notNull().default(0),
  pendingCount: integer('pending_count').notNull().default(0),
  discardedCount: integer('discarded_count').notNull().default(0),
  importedBy: integer('imported_by').notNull().references(() => users.id, { onDelete: 'restrict' }),
  createdAt: text('created_at').notNull()
});

export const bankTxMatches = sqliteTable('bank_tx_matches', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  dedupeKey: text('dedupe_key').notNull(),
  txDate: text('tx_date').notNull(),
  amountSen: integer('amount_sen').notNull(),
  bookMonth: text('book_month').notNull(),
  status: text('status', { enum: ['auto', 'manual', 'confirmed'] }).notNull(),
  matchReason: text('match_reason').notNull(),
  householdId: integer('household_id').references(() => households.id, { onDelete: 'restrict' }),
  monthsCount: integer('months_count'),
  paymentId: integer('payment_id').references(() => payments.id, { onDelete: 'restrict' }),
  createdAt: text('created_at').notNull(),
  resolvedAt: text('resolved_at')
}, (table) => [
  uniqueIndex('bank_tx_matches_dedupe_key_unique').on(table.dedupeKey)
]);

export const senderAliases = sqliteTable('sender_aliases', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  senderName: text('sender_name').notNull(),
  householdId: integer('household_id').notNull().references(() => households.id, { onDelete: 'cascade' }),
  createdAt: text('created_at').notNull()
}, (table) => [
  uniqueIndex('sender_aliases_sender_name_unique').on(table.senderName)
]);

export const waReminders = sqliteTable('wa_reminders', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  householdId: integer('household_id').notNull().references(() => households.id, { onDelete: 'restrict' }),
  kind: text('kind', { enum: ['reminder', 'bukti'] }).notNull(),
  message: text('message').notNull(),
  recordedBy: integer('recorded_by').notNull().references(() => users.id, { onDelete: 'restrict' }),
  createdAt: text('created_at').notNull()
});

export const sessions = sqliteTable('sessions', {
  tokenHash: text('token_hash').primaryKey(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  expiresAt: text('expires_at').notNull(),
  createdAt: text('created_at').notNull()
});

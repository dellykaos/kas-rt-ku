CREATE TABLE `cash_report_detail_rows` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`period_id` integer NOT NULL,
	`batch_id` text NOT NULL,
	`row_key` text NOT NULL,
	`detail_date` text,
	`description` text NOT NULL,
	`amount_sen` integer,
	`date_in_period` integer,
	`flags_json` text NOT NULL,
	`provenance_json` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`period_id`) REFERENCES `cash_report_periods`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`batch_id`) REFERENCES `cash_report_import_batches`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cash_report_detail_rows_row_key_unique` ON `cash_report_detail_rows` (`row_key`);--> statement-breakpoint
CREATE TABLE `cash_report_import_batches` (
	`id` text PRIMARY KEY NOT NULL,
	`contract_version` integer NOT NULL,
	`input_fingerprint` text NOT NULL,
	`result_fingerprint` text NOT NULL,
	`target_fingerprint` text NOT NULL,
	`manifest_sha256` text NOT NULL,
	`payload_hash` text NOT NULL,
	`operator_label` text NOT NULL,
	`inserted_period_count` integer NOT NULL,
	`inserted_row_count` integer NOT NULL,
	`excluded_row_count` integer NOT NULL,
	`inserted_detail_row_count` integer NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `cash_report_period_accounts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`period_id` integer NOT NULL,
	`account_key` text NOT NULL,
	`opening_balance_sen` integer NOT NULL,
	`closing_balance_sen` integer NOT NULL,
	`workbook_income_sen` integer NOT NULL,
	`workbook_expense_sen` integer NOT NULL,
	`row_income_sen` integer NOT NULL,
	`row_expense_sen` integer NOT NULL,
	`transfer_in_sen` integer DEFAULT 0 NOT NULL,
	`transfer_out_sen` integer DEFAULT 0 NOT NULL,
	`reconciliation_status` text NOT NULL,
	`reconciliation_difference_sen` integer NOT NULL,
	FOREIGN KEY (`period_id`) REFERENCES `cash_report_periods`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "cash_report_period_accounts_key_check" CHECK("cash_report_period_accounts"."account_key" IN ('bca', 'cash', 'legacy_combined')),
	CONSTRAINT "cash_report_period_accounts_reconciliation_check" CHECK("cash_report_period_accounts"."reconciliation_status" IN ('pass', 'fail'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cash_report_period_accounts_period_account_unique` ON `cash_report_period_accounts` (`period_id`,`account_key`);--> statement-breakpoint
CREATE TABLE `cash_report_periods` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`batch_id` text NOT NULL,
	`period` text NOT NULL,
	`layout` text NOT NULL,
	`verdict` text NOT NULL,
	`source_sheet_name` text NOT NULL,
	`flags_json` text NOT NULL,
	`transfer_pair_count` integer DEFAULT 0 NOT NULL,
	`unmatched_transfer_count` integer DEFAULT 0 NOT NULL,
	`ambiguous_transfer_count` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`batch_id`) REFERENCES `cash_report_import_batches`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "cash_report_periods_period_check" CHECK("cash_report_periods"."period" GLOB '????-??'),
	CONSTRAINT "cash_report_periods_layout_check" CHECK("cash_report_periods"."layout" IN ('canonical_split', 'legacy_combined')),
	CONSTRAINT "cash_report_periods_verdict_check" CHECK("cash_report_periods"."verdict" IN ('ready', 'review', 'blocked'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cash_report_periods_period_unique` ON `cash_report_periods` (`period`);--> statement-breakpoint
CREATE TABLE `cash_report_rows` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`period_id` integer NOT NULL,
	`batch_id` text NOT NULL,
	`row_key` text NOT NULL,
	`account_key` text NOT NULL,
	`section` text NOT NULL,
	`direction` text NOT NULL,
	`description` text NOT NULL,
	`normalized_label` text NOT NULL,
	`source_category_key` text NOT NULL,
	`amount_sen` integer NOT NULL,
	`transaction_date` text,
	`date_granularity` text NOT NULL,
	`is_internal_transfer` integer DEFAULT false NOT NULL,
	`transfer_direction` text,
	`transfer_pair_status` text NOT NULL,
	`transfer_pair_id` text,
	`included_in_total_formula` integer DEFAULT true NOT NULL,
	`flags_json` text NOT NULL,
	`provenance_json` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`period_id`) REFERENCES `cash_report_periods`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`batch_id`) REFERENCES `cash_report_import_batches`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "cash_report_rows_amount_nonzero_check" CHECK("cash_report_rows"."amount_sen" <> 0),
	CONSTRAINT "cash_report_rows_account_key_check" CHECK("cash_report_rows"."account_key" IN ('bca', 'cash', 'legacy_combined')),
	CONSTRAINT "cash_report_rows_direction_check" CHECK("cash_report_rows"."direction" IN ('income', 'expense')),
	CONSTRAINT "cash_report_rows_date_granularity_check" CHECK("cash_report_rows"."date_granularity" IN ('day', 'period_aggregate'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cash_report_rows_row_key_unique` ON `cash_report_rows` (`row_key`);
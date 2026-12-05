CREATE TABLE `cash_book_settings` (
	`id` text PRIMARY KEY NOT NULL,
	`cash_opening_month` text,
	`confirmed_at` text,
	`confirmed_by` integer,
	FOREIGN KEY (`confirmed_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "cash_book_settings_singleton_check" CHECK("cash_book_settings"."id" = 'singleton')
);
--> statement-breakpoint
CREATE TABLE `cash_transactions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`tx_date` text NOT NULL,
	`account_id` text NOT NULL,
	`kind` text NOT NULL,
	`category_id` integer,
	`description` text NOT NULL,
	`amount_sen` integer NOT NULL,
	`transfer_to_account_id` text,
	`receipt_image` blob,
	`receipt_mime` text,
	`entry_kind` text DEFAULT 'normal' NOT NULL,
	`reverses_tx_id` integer,
	`idempotency_key` text,
	`recorded_by` integer NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`category_id`) REFERENCES `expense_categories`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`transfer_to_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`reverses_tx_id`) REFERENCES `cash_transactions`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`recorded_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cash_transactions_idempotency_key_unique` ON `cash_transactions` (`idempotency_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `cash_transactions_reverses_tx_unique` ON `cash_transactions` (`reverses_tx_id`);--> statement-breakpoint
CREATE TABLE `expense_categories` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `expense_categories_name_unique` ON `expense_categories` (`name`);
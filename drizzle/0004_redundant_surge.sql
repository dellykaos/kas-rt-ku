CREATE TABLE `bank_imports` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`auto_count` integer DEFAULT 0 NOT NULL,
	`manual_count` integer DEFAULT 0 NOT NULL,
	`duplicate_count` integer DEFAULT 0 NOT NULL,
	`pending_count` integer DEFAULT 0 NOT NULL,
	`discarded_count` integer DEFAULT 0 NOT NULL,
	`imported_by` integer NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`imported_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE TABLE `bank_tx_matches` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`dedupe_key` text NOT NULL,
	`tx_date` text NOT NULL,
	`amount_sen` integer NOT NULL,
	`book_month` text NOT NULL,
	`status` text NOT NULL,
	`match_reason` text NOT NULL,
	`household_id` integer,
	`months_count` integer,
	`payment_id` integer,
	`created_at` text NOT NULL,
	`resolved_at` text,
	FOREIGN KEY (`household_id`) REFERENCES `households`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`payment_id`) REFERENCES `payments`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE UNIQUE INDEX `bank_tx_matches_dedupe_key_unique` ON `bank_tx_matches` (`dedupe_key`);--> statement-breakpoint
CREATE TABLE `sender_aliases` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`sender_name` text NOT NULL,
	`household_id` integer NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`household_id`) REFERENCES `households`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sender_aliases_sender_name_unique` ON `sender_aliases` (`sender_name`);
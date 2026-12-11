CREATE TABLE `household_import_batches` (
	`id` text PRIMARY KEY NOT NULL,
	`contract_version` integer NOT NULL,
	`input_fingerprint` text NOT NULL,
	`target_fingerprint` text NOT NULL,
	`result_fingerprint` text NOT NULL,
	`manifest_sha256` text NOT NULL,
	`payload_hash` text NOT NULL,
	`operator_label` text NOT NULL,
	`inserted_count` integer NOT NULL,
	`excluded_count` integer NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `household_monthly_history` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`household_id` integer NOT NULL,
	`bill_month` text NOT NULL,
	`semantic_status` text NOT NULL,
	`batch_id` text NOT NULL,
	`provenance_ref` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`household_id`) REFERENCES `households`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`batch_id`) REFERENCES `household_import_batches`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "household_monthly_history_month_check" CHECK("household_monthly_history"."bill_month" GLOB '????-??')
);
--> statement-breakpoint
CREATE UNIQUE INDEX `household_monthly_history_household_month_unique` ON `household_monthly_history` (`household_id`,`bill_month`);
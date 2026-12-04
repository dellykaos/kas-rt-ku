CREATE TABLE `household_status_changes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`household_id` integer NOT NULL,
	`status` text NOT NULL,
	`effective_month` text NOT NULL,
	FOREIGN KEY (`household_id`) REFERENCES `households`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `households` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`house_number` integer NOT NULL,
	`house_letter` text DEFAULT '' NOT NULL,
	`label` text NOT NULL,
	`unique_code` integer NOT NULL,
	`head_name` text NOT NULL,
	`wa_phone` text,
	`billing_start_month` text NOT NULL,
	`opening_arrears_months` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `households_label_unique` ON `households` (`label`);--> statement-breakpoint
CREATE UNIQUE INDEX `households_unique_code_unique` ON `households` (`unique_code`);
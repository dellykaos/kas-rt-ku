CREATE TABLE `report_assets` (
	`slot` text PRIMARY KEY NOT NULL,
	`image` blob NOT NULL,
	`mime` text NOT NULL,
	CONSTRAINT "report_assets_slot_check" CHECK("report_assets"."slot" IN ('logo_left', 'logo_right')),
	CONSTRAINT "report_assets_mime_check" CHECK("report_assets"."mime" IN ('image/png', 'image/jpeg', 'image/webp'))
);

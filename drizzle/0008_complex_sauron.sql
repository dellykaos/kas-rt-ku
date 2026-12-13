ALTER TABLE `users` ADD `display_name` text NOT NULL DEFAULT '';--> statement-breakpoint
ALTER TABLE `users` ADD `role` text NOT NULL DEFAULT 'viewer' CHECK("role" IN ('bendahara', 'rt', 'viewer'));--> statement-breakpoint
ALTER TABLE `users` ADD `is_active` integer NOT NULL DEFAULT 0 CHECK("is_active" IN (0, 1));--> statement-breakpoint
ALTER TABLE `users` ADD `auth_version` integer NOT NULL DEFAULT 1;--> statement-breakpoint
UPDATE `users` SET
  `display_name` = CASE WHEN lower(`username`) = 'bendahara' THEN 'Bendahara' ELSE `username` END,
  `role` = CASE WHEN lower(`username`) = 'bendahara' THEN 'bendahara' ELSE 'viewer' END,
  `is_active` = CASE WHEN lower(`username`) = 'bendahara' THEN 1 ELSE 0 END,
  `auth_version` = 1;--> statement-breakpoint
CREATE UNIQUE INDEX `users_username_lower_unique` ON `users` (lower(username));

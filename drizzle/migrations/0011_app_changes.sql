CREATE TABLE `app_changes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` text NOT NULL,
	`seq` integer NOT NULL,
	`app_name` text DEFAULT '' NOT NULL,
	`summary` text NOT NULL,
	`ticker` text DEFAULT '' NOT NULL,
	`detail` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`undone_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `app_changes_user_seq_unique` ON `app_changes` (`user_id`,`seq`);--> statement-breakpoint
-- Apps that registered before editing existed may now ask for it. The person still has to allow it.
UPDATE `oauth_client` SET `scopes` = '["portfolio:read","portfolio:write","offline_access"]' WHERE `scopes` NOT LIKE '%portfolio:write%';
CREATE TABLE `rate_limit` (
	`id` text PRIMARY KEY NOT NULL,
	`key` text NOT NULL,
	`count` integer NOT NULL,
	`last_request` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `rate_limit_key_unique` ON `rate_limit` (`key`);--> statement-breakpoint
ALTER TABLE `lots` ADD `cost_gbp` real;--> statement-breakpoint
ALTER TABLE `lots` ADD `paid_from_cash` integer;--> statement-breakpoint
ALTER TABLE `lots` ADD `split_date` text;--> statement-breakpoint
CREATE INDEX `lots_user_id_idx` ON `lots` (`user_id`);--> statement-breakpoint
ALTER TABLE `trades` ADD `currency` text;--> statement-breakpoint
CREATE INDEX `trades_user_id_idx` ON `trades` (`user_id`);--> statement-breakpoint
CREATE INDEX `cash_flows_user_id_idx` ON `cash_flows` (`user_id`);--> statement-breakpoint
-- Migration 0005 dropped this index by accident. Keep one row each, then put it back.
DELETE FROM `portfolio_meta` WHERE `id` NOT IN (SELECT min(`id`) FROM `portfolio_meta` GROUP BY `user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `portfolio_meta_user_id_unique` ON `portfolio_meta` (`user_id`);
--> statement-breakpoint
-- Imported deposits and fees were kept with the trades, so Cash didn't count them. Move them. Balances already include them.
INSERT INTO `cash_flows` (`user_id`, `type`, `amount_gbp`, `note`, `date`, `created_at`) SELECT `user_id`, CASE `type` WHEN 'deposit' THEN 'deposit' ELSE 'withdrawal' END, `amount_gbp`, CASE `type` WHEN 'fee' THEN 'Fee' ELSE '' END, `date`, `created_at` FROM `trades` WHERE `type` IN ('deposit', 'fee');--> statement-breakpoint
DELETE FROM `trades` WHERE `type` IN ('deposit', 'fee');

CREATE TABLE `layout_snapshot` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`user_id` text,
	`tree_key` text NOT NULL,
	`data_signature` text NOT NULL,
	`settings_signature` text NOT NULL,
	`engine_version` text NOT NULL,
	`layout` text NOT NULL,
	`last_activity_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `layout_snapshot_session_tree_idx` ON `layout_snapshot` (`session_id`,`tree_key`);
--> statement-breakpoint
CREATE INDEX `layout_snapshot_expiry_idx` ON `layout_snapshot` (`expires_at`);
--> statement-breakpoint
CREATE TABLE `layout_position` (
	`snapshot_id` text NOT NULL,
	`person_id` text NOT NULL,
	`x` real NOT NULL,
	`y` real NOT NULL,
	PRIMARY KEY(`snapshot_id`, `person_id`),
	FOREIGN KEY (`snapshot_id`) REFERENCES `layout_snapshot`(`id`) ON UPDATE no action ON DELETE cascade
);

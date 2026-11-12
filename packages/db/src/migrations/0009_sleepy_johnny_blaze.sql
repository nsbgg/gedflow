CREATE TABLE `genealogy_tree_invitation` (
	`id` text PRIMARY KEY NOT NULL,
	`tree_id` text NOT NULL,
	`created_by` text NOT NULL,
	`email` text NOT NULL,
	`role` text NOT NULL,
	`token_hash` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`tree_id`) REFERENCES `genealogy_tree`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `genealogy_tree_invitation_token_hash_unique` ON `genealogy_tree_invitation` (`token_hash`);--> statement-breakpoint
CREATE INDEX `tree_invitation_tree_idx` ON `genealogy_tree_invitation` (`tree_id`);
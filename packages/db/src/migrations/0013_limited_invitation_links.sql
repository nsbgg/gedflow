CREATE TABLE `genealogy_tree_join_request` (
	`id` text PRIMARY KEY NOT NULL,
	`tree_id` text NOT NULL,
	`invitation_id` text NOT NULL,
	`user_id` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`reviewed_at` integer,
	FOREIGN KEY (`tree_id`) REFERENCES `genealogy_tree`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`invitation_id`) REFERENCES `genealogy_tree_invitation`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tree_join_request_invitation_user_idx` ON `genealogy_tree_join_request` (`invitation_id`,`user_id`);--> statement-breakpoint
CREATE INDEX `tree_join_request_tree_idx` ON `genealogy_tree_join_request` (`tree_id`);--> statement-breakpoint
CREATE INDEX `tree_join_request_user_idx` ON `genealogy_tree_join_request` (`user_id`);--> statement-breakpoint
ALTER TABLE `genealogy_tree_invitation` ADD `max_users` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `genealogy_tree_invitation` ADD `approved_users` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `genealogy_tree_invitation` ADD `revoked_at` integer;
--> statement-breakpoint
-- Existing email-bound links must not silently become reusable approval links.
-- Memberships remain unchanged; owners can issue new links under the new flow.
UPDATE `genealogy_tree_invitation` SET `revoked_at` = cast(unixepoch('subsecond') * 1000 as integer), `email` = '';

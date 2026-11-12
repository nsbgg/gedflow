CREATE TABLE `genealogy_tree_history` (
	`tree_id` text NOT NULL,
	`revision` integer NOT NULL,
	`user_id` text,
	`actor_name` text NOT NULL,
	`source` text NOT NULL,
	`operation` text NOT NULL,
	`target_revision` integer,
	`before_state` text,
	`after_state` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`tree_id`, `revision`),
	FOREIGN KEY (`tree_id`) REFERENCES `genealogy_tree`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `tree_history_created_idx` ON `genealogy_tree_history` (`tree_id`,`created_at`);
CREATE TABLE `genealogy_research_media` (
	`id` text PRIMARY KEY NOT NULL,
	`tree_id` text NOT NULL,
	`external_id` text NOT NULL,
	`title` text NOT NULL,
	`src` text NOT NULL,
	`date` text,
	`person_ids` text NOT NULL,
	`place_name` text,
	`latitude` real,
	`longitude` real,
	FOREIGN KEY (`tree_id`) REFERENCES `genealogy_tree`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `research_media_tree_idx` ON `genealogy_research_media` (`tree_id`);--> statement-breakpoint
CREATE TABLE `genealogy_research_note` (
	`id` text PRIMARY KEY NOT NULL,
	`tree_id` text NOT NULL,
	`external_id` text NOT NULL,
	`title` text NOT NULL,
	`text` text NOT NULL,
	`parent_id` text,
	`person_ids` text NOT NULL,
	`sources` text NOT NULL,
	FOREIGN KEY (`tree_id`) REFERENCES `genealogy_tree`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `research_note_tree_idx` ON `genealogy_research_note` (`tree_id`);
CREATE TABLE `genealogy_tree_history_object` (
	`tree_id` text NOT NULL,
	`hash` text NOT NULL,
	`data` text NOT NULL,
	PRIMARY KEY(`tree_id`, `hash`),
	FOREIGN KEY (`tree_id`) REFERENCES `genealogy_tree`(`id`) ON UPDATE no action ON DELETE cascade
);

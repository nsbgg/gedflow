CREATE TABLE `__new_layout_snapshot` (
	`id` text PRIMARY KEY NOT NULL,
	`tree_id` text NOT NULL,
	`session_id` text NOT NULL,
	`user_id` text,
	`tree_key` text NOT NULL,
	`data_signature` text NOT NULL,
	`settings_signature` text NOT NULL,
	`engine_version` text NOT NULL,
	`layout` text NOT NULL,
	`last_activity_at` integer NOT NULL,
	`expires_at` integer,
	FOREIGN KEY (`tree_id`) REFERENCES `genealogy_tree`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
-- Keep the latest owner snapshot for each view of a surviving account tree, including
-- snapshots whose old session expiry has passed. Session-only/orphan rows do
-- not become permanent account data.
INSERT INTO `__new_layout_snapshot`("id", "tree_id", "session_id", "user_id", "tree_key", "data_signature", "settings_signature", "engine_version", "layout", "last_activity_at", "expires_at")
SELECT previous.id, tree.id, previous.session_id, previous.user_id, previous.tree_key,
       previous.data_signature, previous.settings_signature, previous.engine_version,
       previous.layout, previous.last_activity_at, NULL
FROM layout_snapshot previous
JOIN genealogy_tree tree ON previous.tree_key = 'account:' || tree.id
  AND previous.user_id = tree.owner_user_id AND tree.is_temporary = 0
WHERE previous.id = (
  SELECT candidate.id FROM layout_snapshot candidate
  WHERE candidate.tree_key = previous.tree_key AND candidate.user_id = tree.owner_user_id
    AND candidate.settings_signature = previous.settings_signature
    AND candidate.engine_version = previous.engine_version
  ORDER BY candidate.last_activity_at DESC, candidate.id DESC LIMIT 1
);
--> statement-breakpoint
CREATE TABLE `__new_layout_position` (
  `snapshot_id` text NOT NULL,
  `person_id` text NOT NULL,
  `x` real NOT NULL,
  `y` real NOT NULL,
  PRIMARY KEY(`snapshot_id`, `person_id`),
  FOREIGN KEY (`snapshot_id`) REFERENCES `__new_layout_snapshot`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_layout_position` (snapshot_id, person_id, x, y)
SELECT position.snapshot_id, position.person_id, position.x, position.y
FROM layout_position position
JOIN __new_layout_snapshot snapshot ON snapshot.id = position.snapshot_id;
--> statement-breakpoint
DROP TABLE `layout_position`;--> statement-breakpoint
DROP TABLE `layout_snapshot`;--> statement-breakpoint
ALTER TABLE `__new_layout_snapshot` RENAME TO `layout_snapshot`;--> statement-breakpoint
ALTER TABLE `__new_layout_position` RENAME TO `layout_position`;--> statement-breakpoint
CREATE UNIQUE INDEX `layout_snapshot_tree_view_engine_idx` ON `layout_snapshot` (`tree_id`,`settings_signature`,`engine_version`);

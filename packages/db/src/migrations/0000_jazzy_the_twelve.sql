CREATE TABLE `account` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`provider_id` text NOT NULL,
	`user_id` text NOT NULL,
	`access_token` text,
	`refresh_token` text,
	`id_token` text,
	`access_token_expires_at` integer,
	`refresh_token_expires_at` integer,
	`scope` text,
	`password` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `account_userId_idx` ON `account` (`user_id`);--> statement-breakpoint
CREATE TABLE `session` (
	`id` text PRIMARY KEY NOT NULL,
	`expires_at` integer NOT NULL,
	`token` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer NOT NULL,
	`ip_address` text,
	`user_agent` text,
	`user_id` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `session_token_unique` ON `session` (`token`);--> statement-breakpoint
CREATE INDEX `session_userId_idx` ON `session` (`user_id`);--> statement-breakpoint
CREATE TABLE `user` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`email` text NOT NULL,
	`email_verified` integer DEFAULT false NOT NULL,
	`image` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `user_email_unique` ON `user` (`email`);--> statement-breakpoint
CREATE TABLE `verification` (
	`id` text PRIMARY KEY NOT NULL,
	`identifier` text NOT NULL,
	`value` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `verification_identifier_idx` ON `verification` (`identifier`);--> statement-breakpoint
CREATE TABLE `genealogy_date` (
	`id` text PRIMARY KEY NOT NULL,
	`original` text NOT NULL,
	`start_date` text,
	`end_date` text,
	`precision` text,
	`qualifier` text,
	`calendar` text
);
--> statement-breakpoint
CREATE TABLE `genealogy_tree` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_user_id` text,
	`title` text NOT NULL,
	`source_format` text,
	`source_version` text,
	`data` text DEFAULT '[]' NOT NULL,
	`is_temporary` integer DEFAULT false NOT NULL,
	`expires_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`owner_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `genealogy_tree_owner_idx` ON `genealogy_tree` (`owner_user_id`);--> statement-breakpoint
CREATE TABLE `genealogy_image` (
	`id` text PRIMARY KEY NOT NULL,
	`tree_id` text NOT NULL,
	`storage_kind` text NOT NULL,
	`storage_key` text,
	`url` text,
	`mime_type` text,
	`size_bytes` integer,
	`checksum` text,
	`title` text,
	`description` text,
	`custom_data` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`tree_id`) REFERENCES `genealogy_tree`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `genealogy_image_tree_idx` ON `genealogy_image` (`tree_id`);--> statement-breakpoint
CREATE TABLE `genealogy_import_session` (
	`id` text PRIMARY KEY NOT NULL,
	`tree_id` text,
	`user_id` text,
	`source_format` text NOT NULL,
	`file_name` text,
	`source_version` text,
	`status` text NOT NULL,
	`error_data` text,
	`raw_content_key` text,
	`expires_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`completed_at` integer,
	FOREIGN KEY (`tree_id`) REFERENCES `genealogy_tree`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `import_session_tree_idx` ON `genealogy_import_session` (`tree_id`);--> statement-breakpoint
CREATE INDEX `import_session_user_idx` ON `genealogy_import_session` (`user_id`);--> statement-breakpoint
CREATE TABLE `genealogy_note` (
	`id` text PRIMARY KEY NOT NULL,
	`tree_id` text NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` text NOT NULL,
	`text` text NOT NULL,
	`visibility` text DEFAULT 'private' NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`tree_id`) REFERENCES `genealogy_tree`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `genealogy_note_entity_idx` ON `genealogy_note` (`entity_type`,`entity_id`);--> statement-breakpoint
CREATE TABLE `genealogy_person` (
	`id` text PRIMARY KEY NOT NULL,
	`tree_id` text NOT NULL,
	`external_id` text,
	`gender` text,
	`is_living` integer,
	`notes` text,
	`custom_data` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`tree_id`) REFERENCES `genealogy_tree`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `genealogy_person_tree_idx` ON `genealogy_person` (`tree_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `person_tree_external_idx` ON `genealogy_person` (`tree_id`,`external_id`);--> statement-breakpoint
CREATE TABLE `genealogy_person_event` (
	`id` text PRIMARY KEY NOT NULL,
	`person_id` text NOT NULL,
	`type` text NOT NULL,
	`title` text,
	`date_id` text,
	`place_id` text,
	`place_text` text,
	`description` text,
	`cause` text,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`custom_data` text,
	FOREIGN KEY (`person_id`) REFERENCES `genealogy_person`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`date_id`) REFERENCES `genealogy_date`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`place_id`) REFERENCES `genealogy_place`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `person_event_person_idx` ON `genealogy_person_event` (`person_id`);--> statement-breakpoint
CREATE TABLE `genealogy_person_image` (
	`person_id` text NOT NULL,
	`image_id` text NOT NULL,
	`is_primary` integer DEFAULT false NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`crop_x` real,
	`crop_y` real,
	`crop_scale` real,
	PRIMARY KEY(`person_id`, `image_id`),
	FOREIGN KEY (`person_id`) REFERENCES `genealogy_person`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`image_id`) REFERENCES `genealogy_image`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `genealogy_person_name` (
	`id` text PRIMARY KEY NOT NULL,
	`person_id` text NOT NULL,
	`type` text DEFAULT 'birth' NOT NULL,
	`given` text,
	`middle` text,
	`surname` text,
	`prefix` text,
	`suffix` text,
	`nickname` text,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`from_date_id` text,
	`to_date_id` text,
	`original` text,
	`custom_data` text,
	FOREIGN KEY (`person_id`) REFERENCES `genealogy_person`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`from_date_id`) REFERENCES `genealogy_date`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`to_date_id`) REFERENCES `genealogy_date`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `person_name_person_idx` ON `genealogy_person_name` (`person_id`);--> statement-breakpoint
CREATE TABLE `genealogy_person_residence` (
	`id` text PRIMARY KEY NOT NULL,
	`person_id` text NOT NULL,
	`place_id` text,
	`place_text` text,
	`from_date_id` text,
	`to_date_id` text,
	`description` text,
	`custom_data` text,
	FOREIGN KEY (`person_id`) REFERENCES `genealogy_person`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`place_id`) REFERENCES `genealogy_place`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`from_date_id`) REFERENCES `genealogy_date`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`to_date_id`) REFERENCES `genealogy_date`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `person_residence_person_idx` ON `genealogy_person_residence` (`person_id`);--> statement-breakpoint
CREATE TABLE `genealogy_place` (
	`id` text PRIMARY KEY NOT NULL,
	`tree_id` text NOT NULL,
	`name` text NOT NULL,
	`type` text,
	`country` text,
	`region` text,
	`city` text,
	`latitude` real,
	`longitude` real,
	`custom_data` text,
	FOREIGN KEY (`tree_id`) REFERENCES `genealogy_tree`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `genealogy_place_tree_idx` ON `genealogy_place` (`tree_id`);--> statement-breakpoint
CREATE TABLE `genealogy_relationship` (
	`id` text PRIMARY KEY NOT NULL,
	`tree_id` text NOT NULL,
	`type` text NOT NULL,
	`subtype` text,
	`start_date_id` text,
	`end_date_id` text,
	`end_reason` text,
	`place_id` text,
	`place_text` text,
	`certainty` text,
	`notes` text,
	`custom_data` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`tree_id`) REFERENCES `genealogy_tree`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`start_date_id`) REFERENCES `genealogy_date`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`end_date_id`) REFERENCES `genealogy_date`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`place_id`) REFERENCES `genealogy_place`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `genealogy_relationship_tree_idx` ON `genealogy_relationship` (`tree_id`);--> statement-breakpoint
CREATE TABLE `genealogy_relationship_child` (
	`relationship_id` text NOT NULL,
	`child_id` text NOT NULL,
	`role` text,
	PRIMARY KEY(`relationship_id`, `child_id`),
	FOREIGN KEY (`relationship_id`) REFERENCES `genealogy_relationship`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`child_id`) REFERENCES `genealogy_person`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `relationship_child_child_idx` ON `genealogy_relationship_child` (`child_id`);--> statement-breakpoint
CREATE TABLE `genealogy_relationship_person` (
	`relationship_id` text NOT NULL,
	`person_id` text NOT NULL,
	`role` text,
	PRIMARY KEY(`relationship_id`, `person_id`),
	FOREIGN KEY (`relationship_id`) REFERENCES `genealogy_relationship`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`person_id`) REFERENCES `genealogy_person`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `relationship_person_person_idx` ON `genealogy_relationship_person` (`person_id`);--> statement-breakpoint
CREATE TABLE `genealogy_repository` (
	`id` text PRIMARY KEY NOT NULL,
	`tree_id` text NOT NULL,
	`name` text NOT NULL,
	`type` text,
	`location` text,
	`url` text,
	`custom_data` text,
	FOREIGN KEY (`tree_id`) REFERENCES `genealogy_tree`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `genealogy_source` (
	`id` text PRIMARY KEY NOT NULL,
	`tree_id` text NOT NULL,
	`repository_id` text,
	`type` text,
	`title` text NOT NULL,
	`citation` text,
	`url` text,
	`quality` text,
	`notes` text,
	`custom_data` text,
	FOREIGN KEY (`tree_id`) REFERENCES `genealogy_tree`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`repository_id`) REFERENCES `genealogy_repository`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `genealogy_source_tree_idx` ON `genealogy_source` (`tree_id`);--> statement-breakpoint
CREATE TABLE `genealogy_source_link` (
	`id` text PRIMARY KEY NOT NULL,
	`source_id` text NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` text NOT NULL,
	`detail` text,
	FOREIGN KEY (`source_id`) REFERENCES `genealogy_source`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `source_link_source_idx` ON `genealogy_source_link` (`source_id`);--> statement-breakpoint
CREATE INDEX `source_link_entity_idx` ON `genealogy_source_link` (`entity_type`,`entity_id`);--> statement-breakpoint
CREATE TABLE `genealogy_tree_member` (
	`tree_id` text NOT NULL,
	`user_id` text NOT NULL,
	`role` text DEFAULT 'viewer' NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	PRIMARY KEY(`tree_id`, `user_id`),
	FOREIGN KEY (`tree_id`) REFERENCES `genealogy_tree`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `tree_member_user_idx` ON `genealogy_tree_member` (`user_id`);--> statement-breakpoint
CREATE TABLE `todo` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`text` text NOT NULL,
	`completed` integer DEFAULT false NOT NULL
);

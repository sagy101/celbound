CREATE TABLE `playback_progress` (
	`episode_id` integer NOT NULL,
	`added_at` text NOT NULL,
	`cut` text NOT NULL,
	`position` real NOT NULL,
	`duration` real NOT NULL,
	`intervals` text NOT NULL,
	`mode` text NOT NULL,
	`revision` integer NOT NULL,
	`changed_at` text,
	`undo_revision` text,
	`consumed` integer NOT NULL,
	PRIMARY KEY(`episode_id`, `added_at`, `cut`),
	FOREIGN KEY (`episode_id`) REFERENCES `episode`(`tmdb_id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `playback_session` (
	`episode_id` integer PRIMARY KEY NOT NULL,
	`session` text NOT NULL,
	`owner` text NOT NULL,
	`expires_at` integer NOT NULL,
	`target` text NOT NULL,
	`cut` text NOT NULL,
	`mode` text NOT NULL,
	`consent` text,
	`sequence` integer NOT NULL,
	`digest` text,
	`closed` integer NOT NULL,
	`marked_at` text,
	`completion` text,
	`undo_token` text,
	`milestone` text,
	FOREIGN KEY (`episode_id`) REFERENCES `episode`(`tmdb_id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `playback_session_session_unique` ON `playback_session` (`session`);
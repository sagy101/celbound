CREATE TABLE `episode` (
	`tmdb_id` integer PRIMARY KEY NOT NULL,
	`show_id` integer NOT NULL,
	`season_number` integer NOT NULL,
	`episode_number` integer NOT NULL,
	`name` text NOT NULL,
	`air_date` text,
	`runtime` integer,
	`still_path` text,
	`active` integer DEFAULT true NOT NULL,
	FOREIGN KEY (`show_id`) REFERENCES `show`(`tmdb_id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `episode_show_order` ON `episode` (`show_id`,`active`,`season_number`,`episode_number`);--> statement-breakpoint
CREATE TABLE `show` (
	`tmdb_id` integer PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`original_name` text NOT NULL,
	`overview` text NOT NULL,
	`poster_path` text,
	`backdrop_path` text,
	`tmdb_status` text NOT NULL,
	`first_air_date` text,
	`genres` text NOT NULL,
	`networks` text NOT NULL,
	`manual_status` text,
	`added_at` text NOT NULL,
	`last_activity_at` text NOT NULL,
	`refreshed_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `watch_state` (
	`episode_id` integer PRIMARY KEY NOT NULL,
	`watched` integer NOT NULL,
	`changed_at` text NOT NULL,
	`source` text NOT NULL,
	FOREIGN KEY (`episode_id`) REFERENCES `episode`(`tmdb_id`) ON UPDATE no action ON DELETE cascade
);

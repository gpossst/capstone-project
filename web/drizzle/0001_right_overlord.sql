CREATE TABLE `location_visits` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`location_id` integer NOT NULL,
	`user_id` text NOT NULL,
	`visited` integer DEFAULT false NOT NULL,
	`visited_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`location_id`) REFERENCES `locations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "location_visits_visited_check" CHECK("location_visits"."visited" IN (0, 1))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `location_visits_user_location_idx` ON `location_visits` (`user_id`,`location_id`);--> statement-breakpoint
CREATE INDEX `location_visits_location_id_idx` ON `location_visits` (`location_id`);--> statement-breakpoint
CREATE TABLE `locations` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`latitude` real NOT NULL,
	`longitude` real NOT NULL,
	`address` text,
	`type` text DEFAULT 'location' NOT NULL,
	`release_date` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "locations_latitude_check" CHECK("locations"."latitude" BETWEEN -90 AND 90),
	CONSTRAINT "locations_longitude_check" CHECK("locations"."longitude" BETWEEN -180 AND 180)
);
--> statement-breakpoint
CREATE INDEX `locations_release_date_idx` ON `locations` (`release_date`);
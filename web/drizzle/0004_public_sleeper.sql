CREATE TABLE `trip_locations` (
	`trip_id` text NOT NULL,
	`location_id` integer NOT NULL,
	`distance_meters` real NOT NULL,
	`cumulative_meters` real NOT NULL,
	`points` integer NOT NULL,
	FOREIGN KEY (`trip_id`) REFERENCES `trips`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`location_id`) REFERENCES `locations`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "trip_locations_distance_check" CHECK("trip_locations"."distance_meters" >= 0),
	CONSTRAINT "trip_locations_points_check" CHECK("trip_locations"."points" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `trip_locations_trip_location_idx` ON `trip_locations` (`trip_id`,`location_id`);--> statement-breakpoint
CREATE TABLE `trips` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`latitude` real NOT NULL,
	`longitude` real NOT NULL,
	`distance_meters` real DEFAULT 0 NOT NULL,
	`version` integer DEFAULT 0 NOT NULL,
	`ended_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "trips_distance_check" CHECK("trips"."distance_meters" >= 0),
	CONSTRAINT "trips_latitude_check" CHECK("trips"."latitude" BETWEEN -90 AND 90),
	CONSTRAINT "trips_longitude_check" CHECK("trips"."longitude" BETWEEN -180 AND 180)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `trips_active_user_idx` ON `trips` (`user_id`) WHERE "trips"."ended_at" IS NULL;--> statement-breakpoint
ALTER TABLE `submissions` ADD `trip_id` text REFERENCES trips(id);--> statement-breakpoint
CREATE INDEX `submissions_trip_location_status_idx` ON `submissions` (`trip_id`,`location_id`,`status`);
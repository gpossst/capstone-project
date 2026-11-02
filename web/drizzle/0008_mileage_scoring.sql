CREATE TABLE `route_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`location_id` integer NOT NULL,
	`started_at` integer NOT NULL,
	`stopped_at` integer,
	`distance_meters` real DEFAULT 0 NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`location_id`) REFERENCES `locations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
DROP TRIGGER award_accepted_submission;--> statement-breakpoint
CREATE TABLE `__new_point_awards` (
	`user_id` text NOT NULL,
	`location_id` integer NOT NULL,
	`points` integer NOT NULL,
	`earned_at` integer NOT NULL,
	`week_start` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`location_id`) REFERENCES `locations`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "point_awards_points_check" CHECK("__new_point_awards"."points" >= 0)
);
--> statement-breakpoint
INSERT INTO `__new_point_awards`("user_id", "location_id", "points", "earned_at", "week_start") SELECT "user_id", "location_id", "points", "earned_at", "week_start" FROM `point_awards`;--> statement-breakpoint
DROP TABLE `point_awards`;--> statement-breakpoint
ALTER TABLE `__new_point_awards` RENAME TO `point_awards`;--> statement-breakpoint
CREATE UNIQUE INDEX `point_awards_user_location_idx` ON `point_awards` (`user_id`,`location_id`);--> statement-breakpoint
CREATE INDEX `point_awards_week_idx` ON `point_awards` (`week_start`);--> statement-breakpoint
ALTER TABLE `submissions` ADD `route_distance_meters` real DEFAULT 0 NOT NULL;
--> statement-breakpoint
-- A zero-point award still reserves the user/location against repeat scoring.
CREATE TRIGGER award_accepted_submission AFTER UPDATE OF status ON submissions
WHEN NEW.status = 'accepted' AND OLD.status != 'accepted'
BEGIN
  INSERT INTO point_awards (user_id, location_id, points, earned_at, week_start)
  VALUES (NEW.user_id, NEW.location_id, CASE WHEN NEW.trip_id IS NOT NULL THEN
    COALESCE((SELECT points FROM trip_locations WHERE trip_id = NEW.trip_id AND location_id = NEW.location_id), 0)
    ELSE CAST(NEW.route_distance_meters / 16.09344 AS INTEGER) END, unixepoch() * 1000,
    unixepoch() * 1000 - ((unixepoch() * 1000 + 259200000) % 604800000))
  ON CONFLICT(user_id, location_id) DO NOTHING;
END;

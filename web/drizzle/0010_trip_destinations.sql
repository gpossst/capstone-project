ALTER TABLE `locations` ADD `compensation` text DEFAULT 'points' NOT NULL;--> statement-breakpoint
ALTER TABLE `trips` ADD `destination_id` integer REFERENCES locations(id) ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE `trips` ADD `accuracy` real DEFAULT 100 NOT NULL;
--> statement-breakpoint
UPDATE trips SET destination_id = (
  SELECT location_id FROM trip_locations WHERE trip_id = trips.id ORDER BY rowid DESC LIMIT 1
) WHERE ended_at IS NULL;

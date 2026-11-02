ALTER TABLE `trips` ADD `destination_id` integer REFERENCES locations(id) ON DELETE SET NULL;
--> statement-breakpoint
UPDATE trips SET destination_id = (
  SELECT location_id FROM trip_locations WHERE trip_id = trips.id ORDER BY rowid DESC LIMIT 1
) WHERE ended_at IS NULL;

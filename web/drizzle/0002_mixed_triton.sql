CREATE TABLE `submissions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`location_id` integer NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`latitude` real NOT NULL,
	`longitude` real NOT NULL,
	`accuracy` real NOT NULL,
	`photo_key` text NOT NULL,
	`photo_type` text NOT NULL,
	`review_note` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`location_id`) REFERENCES `locations`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "submissions_status_check" CHECK("submissions"."status" IN ('pending', 'accepted', 'rejected')),
	CONSTRAINT "submissions_latitude_check" CHECK("submissions"."latitude" BETWEEN -90 AND 90),
	CONSTRAINT "submissions_longitude_check" CHECK("submissions"."longitude" BETWEEN -180 AND 180),
	CONSTRAINT "submissions_accuracy_check" CHECK("submissions"."accuracy" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `submissions_photo_key_unique` ON `submissions` (`photo_key`);--> statement-breakpoint
CREATE INDEX `submissions_user_created_idx` ON `submissions` (`user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `submissions_location_id_idx` ON `submissions` (`location_id`);
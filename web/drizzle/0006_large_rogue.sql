CREATE TABLE `friendships` (
	`user_id` text NOT NULL,
	`friend_id` text NOT NULL,
	`requested_by` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`friend_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`requested_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "friendships_order_check" CHECK("friendships"."user_id" < "friendships"."friend_id"),
	CONSTRAINT "friendships_requester_check" CHECK("friendships"."requested_by" IN ("friendships"."user_id", "friendships"."friend_id")),
	CONSTRAINT "friendships_status_check" CHECK("friendships"."status" IN ('pending', 'accepted'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `friendships_pair_idx` ON `friendships` (`user_id`,`friend_id`);--> statement-breakpoint
CREATE INDEX `friendships_friend_idx` ON `friendships` (`friend_id`);--> statement-breakpoint
CREATE TABLE `point_awards` (
	`user_id` text NOT NULL,
	`location_id` integer NOT NULL,
	`points` integer DEFAULT 10 NOT NULL,
	`earned_at` integer NOT NULL,
	`week_start` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`location_id`) REFERENCES `locations`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "point_awards_points_check" CHECK("point_awards"."points" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `point_awards_user_location_idx` ON `point_awards` (`user_id`,`location_id`);--> statement-breakpoint
CREATE INDEX `point_awards_week_idx` ON `point_awards` (`week_start`);--> statement-breakpoint
CREATE TABLE `weekly_rewards` (
	`user_id` text NOT NULL,
	`week_start` integer NOT NULL,
	`points` integer NOT NULL,
	`reward` text DEFAULT 'Weekly winner badge' NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `weekly_rewards_week_user_idx` ON `weekly_rewards` (`week_start`,`user_id`);
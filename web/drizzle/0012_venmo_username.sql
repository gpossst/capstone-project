ALTER TABLE `user` RENAME COLUMN `venmo_email` TO `venmo_username`;--> statement-breakpoint
-- Saved emails are not usernames; clear them so users re-enter a username.
UPDATE `user` SET `venmo_username` = NULL WHERE `venmo_username` LIKE '%@%';

CREATE INDEX `notes_task_idx` ON `notes` (`task_id`);--> statement-breakpoint
CREATE INDEX `notification_queue_task_idx` ON `notification_queue` (`task_id`);--> statement-breakpoint
CREATE INDEX `push_subscriptions_user_idx` ON `push_subscriptions` (`user_id`);--> statement-breakpoint
CREATE INDEX `task_shares_category_idx` ON `task_shares` (`category_id`,`task_id`);
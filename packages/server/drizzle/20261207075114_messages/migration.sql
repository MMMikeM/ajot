CREATE TABLE `messages` (
	`id` text PRIMARY KEY,
	`task_id` text NOT NULL,
	`user_id` text NOT NULL,
	`content` text NOT NULL,
	`edited_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`received_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`on_top_level` integer GENERATED ALWAYS AS (1) VIRTUAL,
	CONSTRAINT `fk_messages_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE,
	CONSTRAINT `message_on_top_level_task` FOREIGN KEY (`task_id`,`on_top_level`) REFERENCES `tasks`(`id`,`top_level`) ON DELETE CASCADE,
	CONSTRAINT "message_content_length" CHECK(length("content") <= 50000),
	CONSTRAINT "message_says_something" CHECK(trim("content") <> '')
);
--> statement-breakpoint
CREATE TABLE `thread_reads` (
	`user_id` text NOT NULL,
	`task_id` text NOT NULL,
	`read_at` text NOT NULL,
	`on_top_level` integer GENERATED ALWAYS AS (1) VIRTUAL,
	CONSTRAINT `thread_reads_pk` PRIMARY KEY(`user_id`, `task_id`),
	CONSTRAINT `fk_thread_reads_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE,
	CONSTRAINT `thread_read_on_top_level_task` FOREIGN KEY (`task_id`,`on_top_level`) REFERENCES `tasks`(`id`,`top_level`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `messages_task_idx` ON `messages` (`task_id`);--> statement-breakpoint
CREATE INDEX `messages_user_idx` ON `messages` (`user_id`);--> statement-breakpoint
CREATE INDEX `thread_reads_task_idx` ON `thread_reads` (`task_id`);
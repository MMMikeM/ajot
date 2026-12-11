CREATE TABLE `task_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`task_id` text NOT NULL,
	`subtask_id` text,
	`user_id` text,
	`kind` text NOT NULL,
	`field` text,
	`before` text,
	`after` text,
	`about_user_id` text,
	`attachment_id` text,
	`at` text NOT NULL,
	`on_top_level` integer GENERATED ALWAYS AS (1) VIRTUAL,
	CONSTRAINT `fk_task_events_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE SET NULL,
	CONSTRAINT `fk_task_events_about_user_id_users_id_fk` FOREIGN KEY (`about_user_id`) REFERENCES `users`(`id`) ON DELETE SET NULL,
	CONSTRAINT `fk_task_events_attachment_id_attachments_id_fk` FOREIGN KEY (`attachment_id`) REFERENCES `attachments`(`id`) ON DELETE CASCADE,
	CONSTRAINT `task_event_on_top_level_task` FOREIGN KEY (`task_id`,`on_top_level`) REFERENCES `tasks`(`id`,`top_level`) ON DELETE CASCADE,
	CONSTRAINT `task_event_subtask_of_task` FOREIGN KEY (`subtask_id`,`task_id`) REFERENCES `tasks`(`id`,`parent_id`) ON DELETE CASCADE,
	CONSTRAINT "task_event_field_only_changed" CHECK(("kind" = 'changed') = ("field" IS NOT NULL)),
	CONSTRAINT "task_event_values_only_changed" CHECK("kind" = 'changed' OR ("before" IS NULL AND "after" IS NULL)),
	CONSTRAINT "task_event_about_someone" CHECK("about_user_id" IS NULL OR "kind" IN ('sent', 'shared', 'unshared')
        OR "field" = 'permission'),
	CONSTRAINT "task_event_attachment_only_files" CHECK(("attachment_id" IS NOT NULL) = ("kind" IN ('attached', 'detached'))),
	CONSTRAINT "task_event_before_length" CHECK(length("before") <= 50000),
	CONSTRAINT "task_event_after_length" CHECK(length("after") <= 50000)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `task_events_created_once_idx` ON `task_events` (`task_id`,coalesce("subtask_id", '')) WHERE "task_events"."kind" IN ('created', 'sent');--> statement-breakpoint
CREATE INDEX `task_events_task_idx` ON `task_events` (`task_id`,`at`);--> statement-breakpoint
CREATE INDEX `task_events_subtask_idx` ON `task_events` (`subtask_id`);--> statement-breakpoint
CREATE INDEX `task_events_user_idx` ON `task_events` (`user_id`);--> statement-breakpoint
CREATE INDEX `task_events_about_user_idx` ON `task_events` (`about_user_id`);--> statement-breakpoint
CREATE INDEX `task_events_attachment_idx` ON `task_events` (`attachment_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `tasks_id_parent_idx` ON `tasks` (`id`,`parent_id`);
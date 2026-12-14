CREATE TABLE `archive_event` (
	`rev` integer PRIMARY KEY NOT NULL,
	`action` text NOT NULL,
	`actor_id` text NOT NULL,
	`occurred_ms` integer NOT NULL,
	`task_id` text,
	`version` integer,
	`details` text NOT NULL,
	FOREIGN KEY (`task_id`,`version`) REFERENCES `file_version`(`task_id`,`version`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `event_task` ON `archive_event` (`task_id`,`version`);--> statement-breakpoint
CREATE TABLE `archive_filing` (
	`task_id` text PRIMARY KEY NOT NULL,
	`version` integer NOT NULL,
	`sha256` text NOT NULL,
	`archive_no` text NOT NULL,
	`volume_no` text NOT NULL,
	`filed_by` text NOT NULL,
	`filed_at` integer NOT NULL,
	`details` text NOT NULL,
	FOREIGN KEY (`volume_no`) REFERENCES `archive_volume`(`volume_no`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`task_id`,`version`,`sha256`) REFERENCES `file_version`(`task_id`,`version`,`sha256`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "nonempty_filing" CHECK(length(trim("archive_filing"."archive_no"))>0 AND length(trim("archive_filing"."volume_no"))>0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `filing_number` ON `archive_filing` (`archive_no`);--> statement-breakpoint
CREATE TABLE `archive_node` (
	`id` text PRIMARY KEY NOT NULL,
	`stage_id` text NOT NULL,
	`position` integer NOT NULL,
	`title` text NOT NULL,
	`details` text NOT NULL,
	FOREIGN KEY (`stage_id`) REFERENCES `archive_stage`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `archive_project` (
	`id` text PRIMARY KEY NOT NULL,
	`rev` integer NOT NULL,
	`legacy_rev` integer NOT NULL,
	`details` text NOT NULL,
	CONSTRAINT "revision_guard" CHECK("archive_project"."rev" >= 0)
);
--> statement-breakpoint
CREATE TABLE `archive_stage` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`title` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `archive_project`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `archive_task` (
	`id` text PRIMARY KEY NOT NULL,
	`node_id` text NOT NULL,
	`position` integer NOT NULL,
	`title` text NOT NULL,
	`status` text NOT NULL,
	`rev` integer NOT NULL,
	`details` text NOT NULL,
	FOREIGN KEY (`node_id`) REFERENCES `archive_node`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `task_node_status` ON `archive_task` (`node_id`,`status`);--> statement-breakpoint
CREATE TABLE `archive_volume` (
	`volume_no` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE `file_version` (
	`task_id` text NOT NULL,
	`version` integer NOT NULL,
	`sha256` text NOT NULL,
	`object_key` text NOT NULL,
	`name` text NOT NULL,
	`mime` text NOT NULL,
	`submitted_by` text NOT NULL,
	`submitted_at` integer NOT NULL,
	`remark` text NOT NULL,
	`replaced` integer NOT NULL,
	`voided` integer NOT NULL,
	`details` text NOT NULL,
	PRIMARY KEY(`task_id`, `version`),
	FOREIGN KEY (`task_id`) REFERENCES `archive_task`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "valid_digest" CHECK("file_version"."version">0 AND length("file_version"."sha256")=64 AND "file_version"."sha256" NOT GLOB '*[^0-9a-f]*')
);
--> statement-breakpoint
CREATE UNIQUE INDEX `version_digest` ON `file_version` (`task_id`,`version`,`sha256`);--> statement-breakpoint
CREATE TABLE `node_confirmation` (
	`id` text PRIMARY KEY NOT NULL,
	`position` integer NOT NULL,
	`node_id` text NOT NULL,
	`actor_id` text NOT NULL,
	`at_ms` integer NOT NULL,
	`details` text NOT NULL,
	FOREIGN KEY (`node_id`) REFERENCES `archive_node`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `project_record` (
	`category` text NOT NULL,
	`position` integer NOT NULL,
	`details` text NOT NULL,
	PRIMARY KEY(`category`, `position`)
);
--> statement-breakpoint
CREATE TABLE `review_seat` (
	`task_id` text NOT NULL,
	`position` integer NOT NULL,
	`kind` text NOT NULL,
	`role_id` text NOT NULL,
	`account_id` text NOT NULL,
	`status` text NOT NULL,
	`details` text NOT NULL,
	PRIMARY KEY(`task_id`, `kind`, `position`),
	FOREIGN KEY (`task_id`) REFERENCES `archive_task`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `seat_pending` ON `review_seat` (`account_id`,`status`);--> statement-breakpoint
CREATE TABLE `task_log` (
	`task_id` text NOT NULL,
	`position` integer NOT NULL,
	`action` text NOT NULL,
	`actor_id` text NOT NULL,
	`at_ms` integer NOT NULL,
	`details` text NOT NULL,
	PRIMARY KEY(`task_id`, `position`),
	FOREIGN KEY (`task_id`) REFERENCES `archive_task`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `log_time` ON `task_log` (`at_ms`);--> statement-breakpoint
CREATE TABLE `task_return` (
	`task_id` text NOT NULL,
	`position` integer NOT NULL,
	`version` integer NOT NULL,
	`reason` text NOT NULL,
	`actor_id` text NOT NULL,
	`at_ms` integer NOT NULL,
	`details` text NOT NULL,
	PRIMARY KEY(`task_id`, `position`),
	FOREIGN KEY (`task_id`) REFERENCES `archive_task`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`task_id`,`version`) REFERENCES `file_version`(`task_id`,`version`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `transfer_batch` (
	`id` text PRIMARY KEY NOT NULL,
	`position` integer NOT NULL,
	`receiver_id` text NOT NULL,
	`status` text NOT NULL,
	`details` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `transfer_item` (
	`batch_id` text NOT NULL,
	`position` integer NOT NULL,
	`task_id` text NOT NULL,
	`version` integer NOT NULL,
	`sha256` text NOT NULL,
	`details` text NOT NULL,
	PRIMARY KEY(`batch_id`, `position`),
	FOREIGN KEY (`batch_id`) REFERENCES `transfer_batch`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`task_id`,`version`,`sha256`) REFERENCES `file_version`(`task_id`,`version`,`sha256`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `transfer_once` ON `transfer_item` (`task_id`,`version`);
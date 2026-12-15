CREATE TABLE `access_event` (
	`request_id` text PRIMARY KEY NOT NULL,
	`actor` text NOT NULL,
	`action` text NOT NULL,
	`target` text NOT NULL,
	`status` integer NOT NULL,
	`at_ms` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `access_time` ON `access_event` (`at_ms`);--> statement-breakpoint
CREATE TABLE `upload_chunk` (
	`actor` text NOT NULL,
	`task` text NOT NULL,
	`digest` text NOT NULL,
	`part` integer NOT NULL,
	`expires` integer NOT NULL,
	`payload` text NOT NULL,
	PRIMARY KEY(`actor`, `task`, `digest`, `part`)
);
--> statement-breakpoint
CREATE INDEX `stage_expiry` ON `upload_chunk` (`expires`);
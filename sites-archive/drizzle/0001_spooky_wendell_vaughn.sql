CREATE TABLE `document_index` (
	`task_id` text NOT NULL,
	`version` integer NOT NULL,
	`sha256` text NOT NULL,
	`format` text NOT NULL,
	`method` text NOT NULL,
	`suggested` text NOT NULL,
	`document_no` text NOT NULL,
	`document_date` text NOT NULL,
	`organization` text NOT NULL,
	`discipline` text NOT NULL,
	`revision` text NOT NULL,
	`keywords` text NOT NULL,
	`submitted_by` text NOT NULL,
	`submitted_at` integer NOT NULL,
	PRIMARY KEY(`task_id`, `version`)
);
--> statement-breakpoint
CREATE INDEX `idx_document_no` ON `document_index` (`document_no`);--> statement-breakpoint
CREATE INDEX `idx_document_date` ON `document_index` (`document_date`);--> statement-breakpoint
CREATE INDEX `idx_document_sha` ON `document_index` (`sha256`);
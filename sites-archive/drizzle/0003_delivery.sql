DROP INDEX `transfer_once`;--> statement-breakpoint
CREATE UNIQUE INDEX `transfer_entry` ON `transfer_item` (`batch_id`,`task_id`,`version`);--> statement-breakpoint
CREATE INDEX `transfer_match` ON `transfer_item` (`task_id`,`version`);--> statement-breakpoint
CREATE UNIQUE INDEX `filing_position` ON `archive_filing` (`volume_no`,json_extract(details,'$.meta.item'));

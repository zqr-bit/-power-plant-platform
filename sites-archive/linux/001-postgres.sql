-- PostgreSQL 17. Single project. Milliseconds are int8.
CREATE TABLE "accounts" (
	"id" text PRIMARY KEY NOT NULL,
	"username" text NOT NULL,
	"display_name" text NOT NULL,
	"role_id" text NOT NULL,
	"password_hash" text NOT NULL,
	"is_admin" bigint DEFAULT 0 NOT NULL,
	"disabled" bigint DEFAULT 0 NOT NULL,
	"created_at" bigint NOT NULL
);
CREATE UNIQUE INDEX "accounts_username_unique" ON "accounts" ("username");
CREATE TABLE "sessions" (
	"token" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"expires_at" bigint NOT NULL,
	FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON UPDATE no action ON DELETE no action
);
CREATE TABLE "login_attempts" (
	"key" text PRIMARY KEY NOT NULL,
	"count" bigint DEFAULT 0 NOT NULL,
	"window_start" bigint NOT NULL
);
CREATE TABLE "desk_state" (
	"id" bigint PRIMARY KEY NOT NULL,
	"rev" bigint DEFAULT 0 NOT NULL,
	"body" text DEFAULT '{}' NOT NULL
);
CREATE TABLE "archive_project" (
	"id" text PRIMARY KEY NOT NULL,
	"rev" bigint NOT NULL,
	"legacy_rev" bigint NOT NULL,
	"details" text NOT NULL,
	CONSTRAINT "revision_guard" CHECK("archive_project"."rev" >= 0)
);
CREATE TABLE "archive_stage" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"title" text NOT NULL,
	FOREIGN KEY ("project_id") REFERENCES "archive_project"("id") ON UPDATE no action ON DELETE no action
);
CREATE TABLE "archive_node" (
	"id" text PRIMARY KEY NOT NULL,
	"stage_id" text NOT NULL,
	"position" bigint NOT NULL,
	"title" text NOT NULL,
	"details" text NOT NULL,
	FOREIGN KEY ("stage_id") REFERENCES "archive_stage"("id") ON UPDATE no action ON DELETE no action
);
CREATE TABLE "archive_task" (
	"id" text PRIMARY KEY NOT NULL,
	"node_id" text NOT NULL,
	"position" bigint NOT NULL,
	"title" text NOT NULL,
	"status" text NOT NULL,
	"rev" bigint NOT NULL,
	"details" text NOT NULL,
	FOREIGN KEY ("node_id") REFERENCES "archive_node"("id") ON UPDATE no action ON DELETE no action
);
CREATE INDEX "task_node_status" ON "archive_task" ("node_id","status");
CREATE TABLE "file_version" (
	"task_id" text NOT NULL,
	"version" bigint NOT NULL,
	"sha256" text NOT NULL,
	"object_key" text NOT NULL,
	"name" text NOT NULL,
	"mime" text NOT NULL,
	"submitted_by" text NOT NULL,
	"submitted_at" bigint NOT NULL,
	"remark" text NOT NULL,
	"replaced" bigint NOT NULL,
	"voided" bigint NOT NULL,
	"details" text NOT NULL,
	PRIMARY KEY("task_id", "version"),
	FOREIGN KEY ("task_id") REFERENCES "archive_task"("id") ON UPDATE no action ON DELETE no action,
	CONSTRAINT "valid_digest" CHECK("file_version"."version">0 AND length("file_version"."sha256")=64 AND "file_version"."sha256" ~ '^[0-9a-f]{64}$')
);
CREATE UNIQUE INDEX "version_digest" ON "file_version" ("task_id","version","sha256");
CREATE TABLE "document_index" (
	"task_id" text NOT NULL,
	"version" bigint NOT NULL,
	"sha256" text NOT NULL,
	"format" text NOT NULL,
	"method" text NOT NULL,
	"suggested" text NOT NULL,
	"document_no" text NOT NULL,
	"document_date" text NOT NULL,
	"organization" text NOT NULL,
	"discipline" text NOT NULL,
	"revision" text NOT NULL,
	"keywords" text NOT NULL,
	"submitted_by" text NOT NULL,
	"submitted_at" bigint NOT NULL,
	PRIMARY KEY("task_id", "version"),
 FOREIGN KEY(task_id,version,sha256) REFERENCES file_version(task_id,version,sha256)
);
CREATE INDEX "idx_document_no" ON "document_index" ("document_no");
CREATE INDEX "idx_document_date" ON "document_index" ("document_date");
CREATE INDEX "idx_document_sha" ON "document_index" ("sha256");
CREATE TABLE "review_seat" (
	"task_id" text NOT NULL,
	"position" bigint NOT NULL,
	"kind" text NOT NULL,
	"role_id" text NOT NULL,
	"account_id" text NOT NULL,
	"status" text NOT NULL,
	"details" text NOT NULL,
	PRIMARY KEY("task_id", "kind", "position"),
	FOREIGN KEY ("task_id") REFERENCES "archive_task"("id") ON UPDATE no action ON DELETE no action
);
CREATE INDEX "seat_pending" ON "review_seat" ("account_id","status");
CREATE TABLE "task_return" (
	"task_id" text NOT NULL,
	"position" bigint NOT NULL,
	"version" bigint NOT NULL,
	"reason" text NOT NULL,
	"actor_id" text NOT NULL,
	"at_ms" bigint NOT NULL,
	"details" text NOT NULL,
	PRIMARY KEY("task_id", "position"),
	FOREIGN KEY ("task_id") REFERENCES "archive_task"("id") ON UPDATE no action ON DELETE no action,
	FOREIGN KEY ("task_id","version") REFERENCES "file_version"("task_id","version") ON UPDATE no action ON DELETE no action
);
CREATE TABLE "task_log" (
	"task_id" text NOT NULL,
	"position" bigint NOT NULL,
	"action" text NOT NULL,
	"actor_id" text NOT NULL,
	"at_ms" bigint NOT NULL,
	"details" text NOT NULL,
	PRIMARY KEY("task_id", "position"),
	FOREIGN KEY ("task_id") REFERENCES "archive_task"("id") ON UPDATE no action ON DELETE no action
);
CREATE INDEX "log_time" ON "task_log" ("at_ms");
CREATE TABLE "archive_volume" (
	"volume_no" text PRIMARY KEY NOT NULL
);
CREATE TABLE "archive_filing" (
	"task_id" text PRIMARY KEY NOT NULL,
	"version" bigint NOT NULL,
	"sha256" text NOT NULL,
	"archive_no" text NOT NULL,
	"volume_no" text NOT NULL,
	"filed_by" text NOT NULL,
	"filed_at" bigint NOT NULL,
	"details" text NOT NULL,
	FOREIGN KEY ("volume_no") REFERENCES "archive_volume"("volume_no") ON UPDATE no action ON DELETE no action,
	FOREIGN KEY ("task_id","version","sha256") REFERENCES "file_version"("task_id","version","sha256") ON UPDATE no action ON DELETE no action,
	CONSTRAINT "nonempty_filing" CHECK(length(trim("archive_filing"."archive_no"))>0 AND length(trim("archive_filing"."volume_no"))>0)
);
CREATE UNIQUE INDEX "filing_number" ON "archive_filing" ("archive_no");
CREATE TABLE "transfer_batch" (
	"id" text PRIMARY KEY NOT NULL,
	"position" bigint NOT NULL,
	"receiver_id" text NOT NULL,
	"status" text NOT NULL,
	"details" text NOT NULL
);
CREATE TABLE "transfer_item" (
	"batch_id" text NOT NULL,
	"position" bigint NOT NULL,
	"task_id" text NOT NULL,
	"version" bigint NOT NULL,
	"sha256" text NOT NULL,
	"details" text NOT NULL,
	PRIMARY KEY("batch_id", "position"),
	FOREIGN KEY ("batch_id") REFERENCES "transfer_batch"("id") ON UPDATE no action ON DELETE no action,
	FOREIGN KEY ("task_id","version","sha256") REFERENCES "file_version"("task_id","version","sha256") ON UPDATE no action ON DELETE no action
);
CREATE UNIQUE INDEX "transfer_once" ON "transfer_item" ("task_id","version");
CREATE TABLE "node_confirmation" (
	"id" text PRIMARY KEY NOT NULL,
	"position" bigint NOT NULL,
	"node_id" text NOT NULL,
	"actor_id" text NOT NULL,
	"at_ms" bigint NOT NULL,
	"details" text NOT NULL,
	FOREIGN KEY ("node_id") REFERENCES "archive_node"("id") ON UPDATE no action ON DELETE no action
);
CREATE TABLE "project_record" (
	"category" text NOT NULL,
	"position" bigint NOT NULL,
	"details" text NOT NULL,
	PRIMARY KEY("category", "position")
);
CREATE TABLE "archive_event" (
	"rev" bigint PRIMARY KEY NOT NULL,
	"action" text NOT NULL,
	"actor_id" text NOT NULL,
	"occurred_ms" bigint NOT NULL,
	"task_id" text,
	"version" bigint,
	"details" text NOT NULL,
	FOREIGN KEY ("task_id","version") REFERENCES "file_version"("task_id","version") ON UPDATE no action ON DELETE no action
);
CREATE INDEX "event_task" ON "archive_event" ("task_id","version");
CREATE UNIQUE INDEX account_login_ci ON accounts(lower(username));
CREATE UNIQUE INDEX object_identity ON file_version(object_key);

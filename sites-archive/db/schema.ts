import { primaryKey, index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const accounts = sqliteTable("accounts", {
  id: text("id").primaryKey(),
  username: text("username").notNull().unique(),
  displayName: text("display_name").notNull(),
  roleId: text("role_id").notNull(),
  passwordHash: text("password_hash").notNull(),
  isAdmin: integer("is_admin").notNull().default(0),
  disabled: integer("disabled").notNull().default(0),
  createdAt: integer("created_at").notNull(),
});

export const sessions = sqliteTable("sessions", {
  token: text("token").primaryKey(),
  accountId: text("account_id").notNull().references(() => accounts.id),
  expiresAt: integer("expires_at").notNull(),
});

export const loginAttempts = sqliteTable("login_attempts", {
  key: text("key").primaryKey(),
  count: integer("count").notNull().default(0),
  windowStart: integer("window_start").notNull(),
});

export const deskState = sqliteTable("desk_state", {
  id: integer("id").primaryKey(),
  rev: integer("rev").notNull().default(0),
  body: text("body").notNull().default("{}"),
});

// One immutable metadata record per file revision. Legacy embedded fields remain readable.
export const documentIndex = sqliteTable("document_index", {
  taskId: text("task_id").notNull(),
  version: integer("version").notNull(),
  sha256: text("sha256").notNull(),
  format: text("format").notNull(),
  method: text("method").notNull(),
  suggested: text("suggested").notNull(),
  documentNo: text("document_no").notNull(),
  documentDate: text("document_date").notNull(),
  organization: text("organization").notNull(),
  discipline: text("discipline").notNull(),
  revision: text("revision").notNull(),
  keywords: text("keywords").notNull(),
  submittedBy: text("submitted_by").notNull(),
  submittedAt: integer("submitted_at").notNull()
}, t => [
  primaryKey({columns:[t.taskId,t.version]}),
  index("idx_document_no").on(t.documentNo),
  index("idx_document_date").on(t.documentDate),
  index("idx_document_sha").on(t.sha256)
]);

import {check, foreignKey, uniqueIndex} from "drizzle-orm/sqlite-core";
import {sql} from "drizzle-orm";
// Single project. Stable task IDs are also the legacy document_index keys.

export const archive_project=sqliteTable("archive_project",{
  id: text("id").notNull(),
  rev: integer("rev").notNull(),
  legacy_rev: integer("legacy_rev").notNull(),
  details: text("details").notNull()
},t=>[
  primaryKey({columns:[t.id]}),
  check("revision_guard",sql`${t.rev} >= 0`)
]);

export const archive_stage=sqliteTable("archive_stage",{
  id: text("id").notNull(),
  project_id: text("project_id").notNull().references(()=>archive_project.id),
  title: text("title").notNull()
},t=>[
  primaryKey({columns:[t.id]})
]);

export const archive_node=sqliteTable("archive_node",{
  id: text("id").notNull(),
  stage_id: text("stage_id").notNull().references(()=>archive_stage.id),
  position: integer("position").notNull(),
  title: text("title").notNull(),
  details: text("details").notNull()
},t=>[
  primaryKey({columns:[t.id]})
]);

export const archive_task=sqliteTable("archive_task",{
  id: text("id").notNull(),
  node_id: text("node_id").notNull().references(()=>archive_node.id),
  position: integer("position").notNull(),
  title: text("title").notNull(),
  status: text("status").notNull(),
  rev: integer("rev").notNull(),
  details: text("details").notNull()
},t=>[
  primaryKey({columns:[t.id]}),
  index("task_node_status").on(t.node_id,t.status)
]);

export const file_version=sqliteTable("file_version",{
  task_id: text("task_id").notNull().references(()=>archive_task.id),
  version: integer("version").notNull(),
  sha256: text("sha256").notNull(),
  object_key: text("object_key").notNull(),
  name: text("name").notNull(),
  mime: text("mime").notNull(),
  submitted_by: text("submitted_by").notNull(),
  submitted_at: integer("submitted_at").notNull(),
  remark: text("remark").notNull(),
  replaced: integer("replaced").notNull(),
  voided: integer("voided").notNull(),
  details: text("details").notNull()
},t=>[
  primaryKey({columns:[t.task_id,t.version]}),
  uniqueIndex("version_digest").on(t.task_id,t.version,t.sha256),check("valid_digest",sql`${t.version}>0 AND length(${t.sha256})=64 AND ${t.sha256} NOT GLOB '*[^0-9a-f]*'`)
]);

export const review_seat=sqliteTable("review_seat",{
  task_id: text("task_id").notNull().references(()=>archive_task.id),
  position: integer("position").notNull(),
  kind: text("kind").notNull(),
  role_id: text("role_id").notNull(),
  account_id: text("account_id").notNull(),
  status: text("status").notNull(),
  details: text("details").notNull()
},t=>[
  primaryKey({columns:[t.task_id,t.kind,t.position]}),
  index("seat_pending").on(t.account_id,t.status)
]);

export const task_log=sqliteTable("task_log",{
  task_id: text("task_id").notNull().references(()=>archive_task.id),
  position: integer("position").notNull(),
  action: text("action").notNull(),
  actor_id: text("actor_id").notNull(),
  at_ms: integer("at_ms").notNull(),
  details: text("details").notNull()
},t=>[
  primaryKey({columns:[t.task_id,t.position]}),
  index("log_time").on(t.at_ms)
]);

export const task_return=sqliteTable("task_return",{
  task_id: text("task_id").notNull().references(()=>archive_task.id),
  position: integer("position").notNull(),
  version: integer("version").notNull(),
  reason: text("reason").notNull(),
  actor_id: text("actor_id").notNull(),
  at_ms: integer("at_ms").notNull(),
  details: text("details").notNull()
},t=>[
  primaryKey({columns:[t.task_id,t.position]}),
  foreignKey({columns:[t.task_id,t.version],foreignColumns:[file_version.task_id,file_version.version]})
]);

export const archive_volume=sqliteTable("archive_volume",{
  volume_no: text("volume_no").notNull()
},t=>[
  primaryKey({columns:[t.volume_no]})
]);

export const archive_filing=sqliteTable("archive_filing",{
  task_id: text("task_id").notNull(),
  version: integer("version").notNull(),
  sha256: text("sha256").notNull(),
  archive_no: text("archive_no").notNull(),
  volume_no: text("volume_no").notNull().references(()=>archive_volume.volume_no),
  filed_by: text("filed_by").notNull(),
  filed_at: integer("filed_at").notNull(),
  details: text("details").notNull()
},t=>[
  primaryKey({columns:[t.task_id]}),
  uniqueIndex("filing_position").on(t.volume_no,sql`json_extract(${t.details},'$.meta.item')`),uniqueIndex("filing_number").on(t.archive_no),check("nonempty_filing",sql`length(trim(${t.archive_no}))>0 AND length(trim(${t.volume_no}))>0`),
  foreignKey({columns:[t.task_id,t.version,t.sha256],foreignColumns:[file_version.task_id,file_version.version,file_version.sha256]})
]);

export const transfer_batch=sqliteTable("transfer_batch",{
  id: text("id").notNull(),
  position: integer("position").notNull(),
  receiver_id: text("receiver_id").notNull(),
  status: text("status").notNull(),
  details: text("details").notNull()
},t=>[
  primaryKey({columns:[t.id]})
]);

export const transfer_item=sqliteTable("transfer_item",{
  batch_id: text("batch_id").notNull().references(()=>transfer_batch.id),
  position: integer("position").notNull(),
  task_id: text("task_id").notNull(),
  version: integer("version").notNull(),
  sha256: text("sha256").notNull(),
  details: text("details").notNull()
},t=>[
  primaryKey({columns:[t.batch_id,t.position]}),
  uniqueIndex("transfer_entry").on(t.batch_id,t.task_id,t.version),index("transfer_match").on(t.task_id,t.version),
  foreignKey({columns:[t.task_id,t.version,t.sha256],foreignColumns:[file_version.task_id,file_version.version,file_version.sha256]})
]);

export const node_confirmation=sqliteTable("node_confirmation",{
  id: text("id").notNull(),
  position: integer("position").notNull(),
  node_id: text("node_id").notNull().references(()=>archive_node.id),
  actor_id: text("actor_id").notNull(),
  at_ms: integer("at_ms").notNull(),
  details: text("details").notNull()
},t=>[
  primaryKey({columns:[t.id]})
]);

export const project_record=sqliteTable("project_record",{
  category: text("category").notNull(),
  position: integer("position").notNull(),
  details: text("details").notNull()
},t=>[
  primaryKey({columns:[t.category,t.position]})
]);

export const archive_event=sqliteTable("archive_event",{
  rev: integer("rev").notNull(),
  action: text("action").notNull(),
  actor_id: text("actor_id").notNull(),
  occurred_ms: integer("occurred_ms").notNull(),
  task_id: text("task_id"),
  version: integer("version"),
  details: text("details").notNull()
},t=>[
  primaryKey({columns:[t.rev]}),
  index("event_task").on(t.task_id,t.version),
  foreignKey({columns:[t.task_id,t.version],foreignColumns:[file_version.task_id,file_version.version]})
]);

export const upload_chunk=sqliteTable("upload_chunk",{
 actor:text("actor").notNull(),task:text("task").notNull(),digest:text("digest").notNull(),
 part:integer("part").notNull(),expires:integer("expires").notNull(),payload:text("payload").notNull()
},t=>[primaryKey({columns:[t.actor,t.task,t.digest,t.part]}),index("stage_expiry").on(t.expires)]);
export const access_event=sqliteTable("access_event",{
 request_id:text("request_id").primaryKey(),actor:text("actor").notNull(),action:text("action").notNull(),
 target:text("target").notNull(),status:integer("status").notNull(),at_ms:integer("at_ms").notNull()
},t=>[index("access_time").on(t.at_ms)]);

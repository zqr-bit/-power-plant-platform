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

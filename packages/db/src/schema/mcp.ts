import { sql } from "drizzle-orm";
import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { user } from "./auth";
import { genealogyTree } from "./genealogy";

export const mcpToken = sqliteTable("mcp_token", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  tokenHash: text("token_hash").notNull(),
  prefix: text("prefix").notNull(),
  canWrite: integer("can_write", { mode: "boolean" }).default(false).notNull(),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }),
  lastUsedAt: integer("last_used_at", { mode: "timestamp_ms" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`).notNull(),
}, table => [uniqueIndex("mcp_token_hash_idx").on(table.tokenHash), index("mcp_token_user_idx").on(table.userId)]);

export const treeChange = sqliteTable("genealogy_tree_change", {
  treeId: text("tree_id").notNull().references(() => genealogyTree.id, { onDelete: "cascade" }),
  requestId: text("request_id").notNull(),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  requestHash: text("request_hash").notNull(),
  revision: integer("revision").notNull(),
  operation: text("operation").notNull(),
  result: text("result", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`).notNull(),
}, table => [primaryKey({ columns: [table.treeId, table.requestId] })]);

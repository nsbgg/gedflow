import { index, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { user } from "./auth";
import { genealogyTree } from "./genealogy";

export type StoredTreeState = { title: string; document: unknown };
export type HistoryStateReference = { format: "gedflow-history-ref-v1"; hash: string };
export type HistoryState = StoredTreeState | HistoryStateReference;
// Objects belong to one tree so access and cascading deletion stay private.
export const treeHistoryObject = sqliteTable("genealogy_tree_history_object", {
  treeId: text("tree_id").notNull().references(() => genealogyTree.id, { onDelete: "cascade" }),
  hash: text("hash").notNull(),
  data: text("data", { mode: "json" }).$type<unknown>().notNull(),
}, table => [primaryKey({ columns: [table.treeId, table.hash] })]);
export const treeHistory = sqliteTable("genealogy_tree_history", {
  treeId: text("tree_id").notNull().references(() => genealogyTree.id, { onDelete: "cascade" }),
  revision: integer("revision").notNull(),
  userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
  actorName: text("actor_name").notNull(),
  source: text("source", { enum: ["web", "mcp", "baseline", "import"] }).notNull(),
  operation: text("operation").notNull(),
  targetRevision: integer("target_revision"),
  before: text("before_state", { mode: "json" }).$type<HistoryState>(),
  after: text("after_state", { mode: "json" }).$type<HistoryState>().notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
}, table => [primaryKey({ columns: [table.treeId, table.revision] }), index("tree_history_created_idx").on(table.treeId, table.createdAt)]);

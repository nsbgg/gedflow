import { sql } from "drizzle-orm";
import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { user } from "./auth";

const createdAt = () => integer("created_at", { mode: "timestamp_ms" }).default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`).notNull();
const updatedAt = () => integer("updated_at", { mode: "timestamp_ms" }).default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`).$onUpdate(() => new Date()).notNull();

export const genealogyTree = sqliteTable("genealogy_tree", {
  id: text("id").primaryKey(),
  ownerUserId: text("owner_user_id").references(() => user.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  sourceFormat: text("source_format", { enum: ["gedcom", "json", "native"] }),
  sourceVersion: text("source_version"),
  revision: integer("revision").default(0).notNull(),
  // Transitional document snapshot used by the first authenticated API.
  // The normalized genealogy tables remain the long-term source of truth.
  data: text("data", { mode: "json" }).$type<unknown>().default(sql`'[]'`).notNull(),
  isTemporary: integer("is_temporary", { mode: "boolean" }).default(false).notNull(),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (table) => [index("genealogy_tree_owner_idx").on(table.ownerUserId)]);

export const treeMember = sqliteTable("genealogy_tree_member", {
  treeId: text("tree_id").notNull().references(() => genealogyTree.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  role: text("role", { enum: ["owner", "editor", "viewer"] }).default("viewer").notNull(),
  createdAt: createdAt(),
}, (table) => [primaryKey({ columns: [table.treeId, table.userId] }), index("tree_member_user_idx").on(table.userId)]);

export const treeInvitation = sqliteTable('genealogy_tree_invitation', {
  id: text('id').primaryKey(),
  treeId: text('tree_id').notNull().references(() => genealogyTree.id, { onDelete: 'cascade' }),
  createdBy: text('created_by').notNull().references(() => user.id, { onDelete: 'cascade' }),
  email: text('email').notNull(),
  role: text('role', { enum: ['editor', 'viewer'] }).notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  maxUsers: integer('max_users').default(1).notNull(),
  approvedUsers: integer('approved_users').default(0).notNull(),
  revokedAt: integer('revoked_at', { mode: 'timestamp_ms' }),
  expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
  createdAt: createdAt(),
}, table => [index('tree_invitation_tree_idx').on(table.treeId)]);

export const treeJoinRequest = sqliteTable('genealogy_tree_join_request', {
  id: text('id').primaryKey(),
  treeId: text('tree_id').notNull().references(() => genealogyTree.id, { onDelete: 'cascade' }),
  invitationId: text('invitation_id').notNull().references(() => treeInvitation.id, { onDelete: 'cascade' }),
  userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
  status: text('status', { enum: ['pending', 'approved', 'rejected', 'revoked'] }).default('pending').notNull(),
  createdAt: createdAt(),
  reviewedAt: integer('reviewed_at', { mode: 'timestamp_ms' }),
}, table => [uniqueIndex('tree_join_request_invitation_user_idx').on(table.invitationId, table.userId), index('tree_join_request_tree_idx').on(table.treeId), index('tree_join_request_user_idx').on(table.userId)]);

export const person = sqliteTable("genealogy_person", {
  id: text("id").primaryKey(),
  treeId: text("tree_id").notNull().references(() => genealogyTree.id, { onDelete: "cascade" }),
  externalId: text("external_id"),
  gender: text("gender"),
  isLiving: integer("is_living", { mode: "boolean" }),
  notes: text("notes"),
  customData: text("custom_data", { mode: "json" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (table) => [index("genealogy_person_tree_idx").on(table.treeId), uniqueIndex("person_tree_external_idx").on(table.treeId, table.externalId)]);

export const dateValue = sqliteTable("genealogy_date", {
  id: text("id").primaryKey(), original: text("original").notNull(), startDate: text("start_date"), endDate: text("end_date"), precision: text("precision"), qualifier: text("qualifier"), calendar: text("calendar"),
});

export const place = sqliteTable("genealogy_place", {
  id: text("id").primaryKey(), treeId: text("tree_id").notNull().references(() => genealogyTree.id, { onDelete: "cascade" }), name: text("name").notNull(), type: text("type"), country: text("country"), region: text("region"), city: text("city"), latitude: real("latitude"), longitude: real("longitude"), customData: text("custom_data", { mode: "json" }),
}, (table) => [index("genealogy_place_tree_idx").on(table.treeId)]);

export const personName = sqliteTable("genealogy_person_name", {
  id: text("id").primaryKey(), personId: text("person_id").notNull().references(() => person.id, { onDelete: "cascade" }), type: text("type").default("birth").notNull(), given: text("given"), middle: text("middle"), surname: text("surname"), prefix: text("prefix"), suffix: text("suffix"), nickname: text("nickname"), sortOrder: integer("sort_order").default(0).notNull(), fromDateId: text("from_date_id").references(() => dateValue.id), toDateId: text("to_date_id").references(() => dateValue.id), original: text("original"), customData: text("custom_data", { mode: "json" }),
}, (table) => [index("person_name_person_idx").on(table.personId)]);

export const personEvent = sqliteTable("genealogy_person_event", {
  id: text("id").primaryKey(), personId: text("person_id").notNull().references(() => person.id, { onDelete: "cascade" }), type: text("type").notNull(), title: text("title"), dateId: text("date_id").references(() => dateValue.id), placeId: text("place_id").references(() => place.id), placeText: text("place_text"), description: text("description"), cause: text("cause"), sortOrder: integer("sort_order").default(0).notNull(), customData: text("custom_data", { mode: "json" }),
}, (table) => [index("person_event_person_idx").on(table.personId)]);

export const personResidence = sqliteTable("genealogy_person_residence", {
  id: text("id").primaryKey(), personId: text("person_id").notNull().references(() => person.id, { onDelete: "cascade" }), placeId: text("place_id").references(() => place.id), placeText: text("place_text"), fromDateId: text("from_date_id").references(() => dateValue.id), toDateId: text("to_date_id").references(() => dateValue.id), description: text("description"), customData: text("custom_data", { mode: "json" }),
}, (table) => [index("person_residence_person_idx").on(table.personId)]);

export const image = sqliteTable("genealogy_image", {
  id: text("id").primaryKey(), treeId: text("tree_id").notNull().references(() => genealogyTree.id, { onDelete: "cascade" }), storageKind: text("storage_kind", { enum: ["inline", "browser", "object"] }).notNull(), storageKey: text("storage_key"), url: text("url"), mimeType: text("mime_type"), sizeBytes: integer("size_bytes"), checksum: text("checksum"), title: text("title"), description: text("description"), customData: text("custom_data", { mode: "json" }), createdAt: createdAt(),
}, (table) => [index("genealogy_image_tree_idx").on(table.treeId)]);

export const personImage = sqliteTable("genealogy_person_image", {
  personId: text("person_id").notNull().references(() => person.id, { onDelete: "cascade" }), imageId: text("image_id").notNull().references(() => image.id, { onDelete: "cascade" }), isPrimary: integer("is_primary", { mode: "boolean" }).default(false).notNull(), sortOrder: integer("sort_order").default(0).notNull(), cropX: real("crop_x"), cropY: real("crop_y"), cropScale: real("crop_scale"),
}, (table) => [primaryKey({ columns: [table.personId, table.imageId] })]);

export const relationship = sqliteTable("genealogy_relationship", {
  id: text("id").primaryKey(), treeId: text("tree_id").notNull().references(() => genealogyTree.id, { onDelete: "cascade" }), type: text("type", { enum: ["partner", "parent_child", "guardian", "other"] }).notNull(), subtype: text("subtype"), startDateId: text("start_date_id").references(() => dateValue.id), endDateId: text("end_date_id").references(() => dateValue.id), endReason: text("end_reason"), placeId: text("place_id").references(() => place.id), placeText: text("place_text"), certainty: text("certainty"), notes: text("notes"), customData: text("custom_data", { mode: "json" }), createdAt: createdAt(), updatedAt: updatedAt(),
}, (table) => [index("genealogy_relationship_tree_idx").on(table.treeId)]);

export const relationshipPerson = sqliteTable("genealogy_relationship_person", {
  relationshipId: text("relationship_id").notNull().references(() => relationship.id, { onDelete: "cascade" }), personId: text("person_id").notNull().references(() => person.id, { onDelete: "cascade" }), role: text("role"),
}, (table) => [primaryKey({ columns: [table.relationshipId, table.personId] }), index("relationship_person_person_idx").on(table.personId)]);

export const relationshipChild = sqliteTable("genealogy_relationship_child", {
  relationshipId: text("relationship_id").notNull().references(() => relationship.id, { onDelete: "cascade" }), childId: text("child_id").notNull().references(() => person.id, { onDelete: "cascade" }), role: text("role"),
}, (table) => [primaryKey({ columns: [table.relationshipId, table.childId] }), index("relationship_child_child_idx").on(table.childId)]);

export const repository = sqliteTable("genealogy_repository", {
  id: text("id").primaryKey(), treeId: text("tree_id").notNull().references(() => genealogyTree.id, { onDelete: "cascade" }), name: text("name").notNull(), type: text("type"), location: text("location"), url: text("url"), customData: text("custom_data", { mode: "json" }),
});

export const source = sqliteTable("genealogy_source", {
  id: text("id").primaryKey(), treeId: text("tree_id").notNull().references(() => genealogyTree.id, { onDelete: "cascade" }), repositoryId: text("repository_id").references(() => repository.id), type: text("type"), title: text("title").notNull(), citation: text("citation"), url: text("url"), quality: text("quality"), notes: text("notes"), customData: text("custom_data", { mode: "json" }),
}, (table) => [index("genealogy_source_tree_idx").on(table.treeId)]);

export const sourceLink = sqliteTable("genealogy_source_link", {
  id: text("id").primaryKey(), sourceId: text("source_id").notNull().references(() => source.id, { onDelete: "cascade" }), entityType: text("entity_type").notNull(), entityId: text("entity_id").notNull(), detail: text("detail"),
}, (table) => [index("source_link_source_idx").on(table.sourceId), index("source_link_entity_idx").on(table.entityType, table.entityId)]);

export const note = sqliteTable("genealogy_note", {
  id: text("id").primaryKey(), treeId: text("tree_id").notNull().references(() => genealogyTree.id, { onDelete: "cascade" }), entityType: text("entity_type").notNull(), entityId: text("entity_id").notNull(), text: text("text").notNull(), visibility: text("visibility", { enum: ["private", "shared"] }).default("private").notNull(), createdAt: createdAt(), updatedAt: updatedAt(),
}, (table) => [index("genealogy_note_entity_idx").on(table.entityType, table.entityId)]);

/** Tree research is independent of person records, so deleting a person keeps
 * notes and photographs while removing their person links in the document. */
export const researchNote = sqliteTable('genealogy_research_note', {
  id: text('id').primaryKey(),
  treeId: text('tree_id').notNull().references(() => genealogyTree.id, { onDelete: 'cascade' }),
  externalId: text('external_id').notNull(),
  title: text('title').notNull(), text: text('text').notNull(), parentId: text('parent_id'),
  personIds: text('person_ids', { mode: 'json' }).$type<string[]>().notNull(),
  sources: text('sources', { mode: 'json' }).$type<Array<{ title: string; url?: string; citation?: string }>>().notNull(),
}, table => [index('research_note_tree_idx').on(table.treeId)]);

export const researchMedia = sqliteTable('genealogy_research_media', {
  id: text('id').primaryKey(),
  treeId: text('tree_id').notNull().references(() => genealogyTree.id, { onDelete: 'cascade' }),
  externalId: text('external_id').notNull(), title: text('title').notNull(), src: text('src').notNull(), date: text('date'),
  personIds: text('person_ids', { mode: 'json' }).$type<string[]>().notNull(),
  placeName: text('place_name'), latitude: real('latitude'), longitude: real('longitude'),
}, table => [index('research_media_tree_idx').on(table.treeId)]);

export const importSession = sqliteTable("genealogy_import_session", {
  id: text("id").primaryKey(), treeId: text("tree_id").references(() => genealogyTree.id, { onDelete: "cascade" }), userId: text("user_id").references(() => user.id, { onDelete: "set null" }), sourceFormat: text("source_format", { enum: ["gedcom", "json"] }).notNull(), fileName: text("file_name"), sourceVersion: text("source_version"), status: text("status", { enum: ["queued", "processing", "completed", "failed"] }).notNull(), errorData: text("error_data", { mode: "json" }), rawContentKey: text("raw_content_key"), expiresAt: integer("expires_at", { mode: "timestamp_ms" }), createdAt: createdAt(), completedAt: integer("completed_at", { mode: "timestamp_ms" }),
}, (table) => [index("import_session_tree_idx").on(table.treeId), index("import_session_user_idx").on(table.userId)]);

export const layoutSnapshot = sqliteTable("layout_snapshot", {
  id: text("id").primaryKey(),
  treeId: text('tree_id').notNull().references(() => genealogyTree.id, { onDelete: 'cascade' }),
  sessionId: text("session_id").notNull(),
  userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
  treeKey: text("tree_key").notNull(),
  dataSignature: text("data_signature").notNull(),
  settingsSignature: text("settings_signature").notNull(),
  engineVersion: text("engine_version").notNull(),
  layout: text("layout", { mode: "json" }).$type<unknown>().notNull(),
  lastActivityAt: integer("last_activity_at", { mode: "timestamp_ms" }).notNull(),
  // Kept nullable for existing tooling; account positioning has no expiry.
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }),
}, (table) => [uniqueIndex("layout_snapshot_tree_view_engine_idx").on(table.treeId, table.settingsSignature, table.engineVersion)]);

export const layoutPosition = sqliteTable("layout_position", {
  snapshotId: text("snapshot_id").notNull().references(() => layoutSnapshot.id, { onDelete: "cascade" }),
  personId: text("person_id").notNull(),
  x: real("x").notNull(),
  y: real("y").notNull(),
}, (table) => [primaryKey({ columns: [table.snapshotId, table.personId] })]);

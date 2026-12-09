import { db } from "@gedflow/db";
import { user } from "@gedflow/db/schema/auth";
import { genealogyTree } from "@gedflow/db/schema/genealogy";
import { treeChange } from "@gedflow/db/schema/mcp";
import { treeHistory } from "@gedflow/db/schema/tree-history";
import { and, desc, eq, lt } from "drizzle-orm";
import { createHash } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { canonicalDocument, validateDocumentReferences } from "./tree-document";
import { diffTreeStates, undoTreeChange, type TreeState } from "./tree-history-diff";
import { syncNormalizedTree } from "./tree-storage";
import { loadHistoryStates, storeHistoryStates } from "./tree-history-objects";
import { treeAccess } from './tree-access';
import { compactHistoryArchive, expandHistoryArchive, type ExpandedHistoryArchive } from '../domain/history-archive';
import { assertUnlockedChanges, collaborativeWrite } from './collaboration';

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
export type HistoryActor = { source: "web" | "mcp"; connectionName?: string };
const state = (value: { title: string; document: unknown }): TreeState => ({ title: value.title, document: canonicalDocument.parse(value.document) });

export async function recordTreeHistory(tx: Transaction, input: {
  treeId: string; revision: number; userId: string; operation: string;
  before: TreeState | null; after: TreeState; actor?: HistoryActor; targetRevision?: number;
}) {
  const [owner] = await tx.select({ name: user.name }).from(user).where(eq(user.id, input.userId)).limit(1);
  const actorName = `${owner?.name || "Account user"}${input.actor?.connectionName ? ` (${input.actor.connectionName})` : ""}`;
  const [beforeReference, afterReference] = await storeHistoryStates(tx, input.treeId, [input.before, input.after]);
  // Existing trees acquire a recoverable baseline before their first new edit.
  if (input.before) await tx.insert(treeHistory).values({
    treeId: input.treeId, revision: input.revision - 1, actorName: "Existing state", source: "baseline",
    operation: "baseline", before: null, after: beforeReference!, createdAt: new Date(),
  }).onConflictDoNothing();
  await tx.insert(treeHistory).values({
    treeId: input.treeId, revision: input.revision, userId: input.userId, actorName,
    source: input.actor?.source || "web", operation: input.operation, targetRevision: input.targetRevision,
    before: beforeReference, after: afterReference!, createdAt: new Date(),
  });
}

export const historyListInput = z.object({ treeId: z.string().min(1).max(200), beforeRevision: z.number().int().nonnegative().optional(), limit: z.number().int().min(1).max(50).default(20) }).strict();
export const historyDetailInput = z.object({ treeId: z.string().min(1).max(200), revision: z.number().int().nonnegative() }).strict();
export const historyPreviewInput = historyDetailInput.extend({ mode: z.enum(["undo", "restore"]) });
export const historyApplyInput = historyPreviewInput.extend({ expectedRevision: z.number().int().nonnegative(), requestId: z.string().min(1).max(128) });

async function ownedTree(userId: string, treeId: string, connection: typeof db | Transaction = db) {
  return (await treeAccess(userId, treeId, 'write', connection)).tree;
}
async function historyEntry(treeId: string, revision: number, connection: typeof db | Transaction = db) {
  const [entry] = await connection.select().from(treeHistory).where(and(eq(treeHistory.treeId, treeId), eq(treeHistory.revision, revision))).limit(1);
  if (!entry) throw new TRPCError({ code: "NOT_FOUND", message: "History entry not found" });
  const [before, after] = await loadHistoryStates(connection, treeId, [entry.before, entry.after]);
  return { ...entry, before: before ?? null, after: after! };
}
const metadata = (entry: typeof treeHistory.$inferSelect) => ({
  revision: entry.revision, actorName: entry.actorName, source: entry.source, operation: entry.operation,
  targetRevision: entry.targetRevision, createdAt: entry.createdAt,
});

export async function listTreeHistory(userId: string, raw: z.input<typeof historyListInput>) {
  const input = historyListInput.parse(raw);
  const tree = await ownedTree(userId, input.treeId);
  const entries = await db.select({ revision: treeHistory.revision, actorName: treeHistory.actorName, source: treeHistory.source,
    operation: treeHistory.operation, targetRevision: treeHistory.targetRevision, createdAt: treeHistory.createdAt })
    .from(treeHistory).where(and(eq(treeHistory.treeId, input.treeId), input.beforeRevision === undefined ? undefined : lt(treeHistory.revision, input.beforeRevision)))
    .orderBy(desc(treeHistory.revision)).limit(input.limit + 1);
  const hasMore = entries.length > input.limit;
  return { currentRevision: tree.revision, entries: entries.slice(0, input.limit), nextCursor: hasMore ? entries[input.limit - 1]!.revision : null };
}

export async function getTreeHistory(userId: string, raw: z.input<typeof historyDetailInput>) {
  const input = historyDetailInput.parse(raw);
  const tree = await ownedTree(userId, input.treeId);
  const entry = await historyEntry(input.treeId, input.revision);
  const differences = entry.before ? diffTreeStates(state(entry.before), state(entry.after)) : [];
  return { ...metadata(entry), currentRevision: tree.revision, differences, canUndo: entry.before !== null };
}

export async function exportTreeHistory(userId: string, raw: { treeId: string; compact?: boolean }) {
  const input = z.object({ treeId: z.string().min(1).max(200), compact: z.boolean().default(false) }).strict().parse(raw);
  await ownedTree(userId, input.treeId);
  const entries = await db.select().from(treeHistory).where(eq(treeHistory.treeId, input.treeId)).orderBy(treeHistory.revision);
  const states = await loadHistoryStates(db, input.treeId, entries.flatMap(entry => [entry.before, entry.after]));
  const archive: ExpandedHistoryArchive = {
    version: 1 as const,
    entries: entries.map((entry, index) => ({
      ...metadata(entry),
      before: states[index * 2] ?? null,
      after: states[index * 2 + 1]!,
    })),
  };
  return input.compact ? compactHistoryArchive(archive) : archive;
}

const historyArchiveInput = z.object({
  treeId: z.string().min(1).max(200),
  archive: z.object({
    version: z.literal(1),
    entries: z.array(z.object({
      revision: z.number().int().nonnegative(), actorName: z.string().min(1).max(200),
      source: z.enum(["web", "mcp", "baseline", "import"]), operation: z.string().min(1).max(100),
      targetRevision: z.number().int().nonnegative().nullable(), createdAt: z.coerce.date(),
      before: z.object({ title: z.string().min(1).max(160), document: canonicalDocument }).nullable(),
      after: z.object({ title: z.string().min(1).max(160), document: canonicalDocument }),
    }).strict()),
  }).strict(),
}).strict();

/** Append portable revisions without removing any history already on the destination tree. */
export async function importTreeHistory(userId: string, raw: { treeId: string; archive: unknown }) {
  await ownedTree(userId, z.string().min(1).max(200).parse(raw.treeId));
  let expanded: ExpandedHistoryArchive;
  try { expanded = expandHistoryArchive(raw.archive); }
  catch { throw new TRPCError({ code: 'BAD_REQUEST', message: 'The version history archive is invalid.' }); }
  const input = historyArchiveInput.parse({ ...raw, archive: expanded });
  const sourceRevisions = input.archive.entries.map(entry => entry.revision);
  if (new Set(sourceRevisions).size !== sourceRevisions.length || sourceRevisions.some((revision, index) => index > 0 && revision <= sourceRevisions[index - 1]!)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "The history archive has invalid revision ordering." });
  }
  for (const entry of input.archive.entries) for (const snapshot of [entry.before, entry.after]) {
    if (snapshot) validateDocumentReferences(snapshot.document);
  }
  return db.transaction(async tx => {
    await ownedTree(userId, input.treeId, tx);
    const [latest] = await tx.select({ revision: treeHistory.revision }).from(treeHistory)
      .where(eq(treeHistory.treeId, input.treeId)).orderBy(desc(treeHistory.revision)).limit(1);
    const offset = (latest?.revision ?? -1) + 1;
    const states = input.archive.entries.flatMap(entry => [entry.before, entry.after]);
    const references = await storeHistoryStates(tx, input.treeId, states);
    const revisionMap = new Map(sourceRevisions.map(revision => [revision, revision + offset]));
    const [importer] = await tx.select({ name: user.name }).from(user).where(eq(user.id, userId)).limit(1);
    const importedAt = new Date();
    const rows = input.archive.entries.map((entry, index) => ({
      treeId: input.treeId, revision: entry.revision + offset, userId, actorName: `${importer?.name || "Account user"} (archive import ${importedAt.toISOString()}; claimed author: ${entry.actorName})`.slice(0, 200),
      source: "import" as const, operation: entry.operation,
      targetRevision: entry.targetRevision === null ? null : revisionMap.get(entry.targetRevision) ?? entry.targetRevision + offset,
      before: references[index * 2], after: references[index * 2 + 1]!, createdAt: entry.createdAt,
    }));
    // Keep each statement below SQLite's variable limit; every batch remains
    // inside this transaction so a later failure rolls the entire import back.
    for (let offset = 0; offset < rows.length; offset += 90) {
      await tx.insert(treeHistory).values(rows.slice(offset, offset + 90));
    }
    const revision = rows.at(-1)?.revision ?? latest?.revision ?? 0;
    await tx.update(genealogyTree).set({ revision }).where(eq(genealogyTree.id, input.treeId));
    return { revision };
  });
}

function proposedState(entry: Awaited<ReturnType<typeof historyEntry>>, current: TreeState, mode: "undo" | "restore") {
  try {
    if (mode === "undo" && !entry.before) throw new Error("This entry is a baseline and cannot be undone");
    const proposed = mode === "restore" ? state(entry.after) : undoTreeChange(state(entry.before!), state(entry.after), current);
    validateDocumentReferences(proposed.document);
    canonicalDocument.parse(proposed.document);
    // Later relationships may make an otherwise valid historical edge cyclic.
    const children = new Map(proposed.document.people.map(person => [person.id, new Set<string>()]));
    const incoming = new Map(proposed.document.people.map(person => [person.id, 0]));
    for (const relation of proposed.document.relationships) if (relation.type === "parent_child") {
      for (const parent of relation.personIds) for (const child of relation.childIds) {
        if (children.get(parent)!.has(child)) continue;
        children.get(parent)!.add(child);
        incoming.set(child, incoming.get(child)! + 1);
      }
    }
    const ready = [...incoming].filter(([, count]) => count === 0).map(([id]) => id);
    for (let index = 0; index < ready.length; index++) for (const child of children.get(ready[index]!)!) {
      incoming.set(child, incoming.get(child)! - 1);
      if (incoming.get(child) === 0) ready.push(child);
    }
    if (ready.length !== proposed.document.people.length) throw new Error("These relationships would create an ancestry cycle");
    return proposed;
  } catch (error) {
    throw new TRPCError({ code: "CONFLICT", message: `Cannot ${mode} this revision: ${error instanceof Error ? error.message : "conflicting later changes"}` });
  }
}
export async function previewTreeHistory(userId: string, raw: z.input<typeof historyPreviewInput>) {
  const input = historyPreviewInput.parse(raw);
  return db.transaction(async tx => {
    const tree = await ownedTree(userId, input.treeId, tx);
    const entry = await historyEntry(input.treeId, input.revision, tx);
    const current = state({ title: tree.title, document: tree.data });
    const proposed = proposedState(entry, current, input.mode);
    return { currentRevision: tree.revision, targetRevision: input.revision, mode: input.mode, differences: diffTreeStates(current, proposed) };
  });
}
export async function applyTreeHistory(userId: string, raw: z.input<typeof historyApplyInput>, actor?: HistoryActor) {
  const input = historyApplyInput.parse(raw);
  const operation = input.mode === "undo" ? "undo_change" : "restore_revision";
  const requestHash = createHash("sha256").update(JSON.stringify({ operation, revision: input.revision })).digest("hex");
  return collaborativeWrite(input.treeId, userId, () => db.transaction(async tx => {
    const tree = await ownedTree(userId, input.treeId, tx);
    const [receipt] = await tx.select().from(treeChange).where(and(eq(treeChange.treeId, input.treeId), eq(treeChange.requestId, input.requestId))).limit(1);
    if (receipt) {
      if (receipt.requestHash !== requestHash) throw new TRPCError({ code: "CONFLICT", message: "This requestId belongs to another operation" });
      return receipt.result as { treeId: string; revision: number };
    }
    if (tree.revision !== input.expectedRevision) throw new TRPCError({ code: "CONFLICT", message: "The tree changed after the preview. Review the changes again." });
    const entry = await historyEntry(input.treeId, input.revision, tx);
    const current = state({ title: tree.title, document: tree.data });
    const proposed = proposedState(entry, current, input.mode);
    const revision = tree.revision + 1;
    assertUnlockedChanges(input.treeId, userId, current.document, proposed.document);
    const changed = await tx.update(genealogyTree).set({ title: proposed.title, data: proposed.document, revision })
      .where(and(eq(genealogyTree.id, input.treeId), eq(genealogyTree.revision, input.expectedRevision))).returning({ id: genealogyTree.id });
    if (!changed.length) throw new TRPCError({ code: "CONFLICT", message: "The tree changed. Review the changes again." });
    await syncNormalizedTree(tx, input.treeId, proposed.document, current.document);
    await recordTreeHistory(tx, { treeId: input.treeId, revision, userId, operation, before: current, after: proposed, actor, targetRevision: input.revision });
    const result = { treeId: input.treeId, revision };
    await tx.insert(treeChange).values({ treeId: input.treeId, requestId: input.requestId, userId, requestHash, revision, operation, result });
    return result;
  }));
}

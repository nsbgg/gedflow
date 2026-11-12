import { db } from "@gedflow/db";
import { treeHistory } from "@gedflow/db/schema/tree-history";
import { and, eq, sql } from "drizzle-orm";
import { isHistoryReference, loadHistoryStates, storeHistoryStates } from "./tree-history-objects";

/** Operator-only backfill. Each entry is atomic, and completed rows are skipped. */
export async function compactTreeHistory(options: { treeId?: string; limit?: number } = {}) {
  const limit = Math.max(1, Math.min(options.limit ?? 20, 100));
  const rows = await db.select({ treeId: treeHistory.treeId, revision: treeHistory.revision }).from(treeHistory)
    .where(and(options.treeId ? eq(treeHistory.treeId, options.treeId) : undefined,
      sql`(json_extract(${treeHistory.after}, '$.format') IS NOT 'gedflow-history-ref-v1' OR (${treeHistory.before} IS NOT NULL AND json_extract(${treeHistory.before}, '$.format') IS NOT 'gedflow-history-ref-v1'))`))
    .orderBy(treeHistory.treeId, treeHistory.revision).limit(limit);
  let compacted = 0;
  for (const row of rows) {
    const changed = await db.transaction(async tx => {
      const [entry] = await tx.select().from(treeHistory).where(and(eq(treeHistory.treeId, row.treeId), eq(treeHistory.revision, row.revision))).limit(1);
      if (!entry || (isHistoryReference(entry.after) && (!entry.before || isHistoryReference(entry.before)))) return false;
      const states = await loadHistoryStates(tx, row.treeId, [entry.before, entry.after]);
      const [before, after] = await storeHistoryStates(tx, row.treeId, states);
      await tx.update(treeHistory).set({ before, after: after! }).where(and(eq(treeHistory.treeId, row.treeId), eq(treeHistory.revision, row.revision)));
      return true;
    });
    if (changed) compacted++;
  }
  return { compacted, scanned: rows.length };
}

/** Rollback preparation for app versions that only understand full snapshots. */
export async function expandTreeHistory(options: { treeId?: string; limit?: number } = {}) {
  const rows = await db.select({ treeId: treeHistory.treeId, revision: treeHistory.revision }).from(treeHistory)
    .where(and(options.treeId ? eq(treeHistory.treeId, options.treeId) : undefined,
      sql`(json_extract(${treeHistory.after}, '$.format') = 'gedflow-history-ref-v1' OR json_extract(${treeHistory.before}, '$.format') = 'gedflow-history-ref-v1')`))
    .orderBy(treeHistory.treeId, treeHistory.revision).limit(Math.max(1, Math.min(options.limit ?? 20, 100)));
  let expanded = 0;
  for (const row of rows) {
    const changed = await db.transaction(async tx => {
      const [entry] = await tx.select().from(treeHistory).where(and(eq(treeHistory.treeId, row.treeId), eq(treeHistory.revision, row.revision))).limit(1);
      if (!entry || (!isHistoryReference(entry.after) && (!entry.before || !isHistoryReference(entry.before)))) return false;
      const [before, after] = await loadHistoryStates(tx, row.treeId, [entry.before, entry.after]);
      await tx.update(treeHistory).set({ before, after: after! }).where(and(eq(treeHistory.treeId, row.treeId), eq(treeHistory.revision, row.revision)));
      return true;
    });
    if (changed) expanded++;
  }
  return { expanded, scanned: rows.length };
}

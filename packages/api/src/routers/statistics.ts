import { z } from 'zod';
import { db } from '@gedflow/db';
import { user } from '@gedflow/db/schema/auth';
import { treeHistory } from '@gedflow/db/schema/tree-history';
import { eq } from 'drizzle-orm';
import { protectedProcedure, router } from '../index';
import { treeAccess } from '../services/tree-access';
import { loadHistoryStates } from '../services/tree-history-objects';

type Contributor = { userId: string | null; name: string; peopleAdded: number; revisions: number };

function personIds(state: { document: unknown } | null): string[] {
  if (!state?.document || typeof state.document !== 'object' || !('people' in state.document) || !Array.isArray(state.document.people)) return [];
  return state.document.people.flatMap((person: unknown) => person && typeof person === 'object' && 'id' in person && typeof person.id === 'string' ? [person.id] : []);
}

export const statisticsRouter = router({
  contributions: protectedProcedure.input(z.object({ treeId: z.string().min(1).max(200) }).strict()).query(async ({ ctx, input }) => {
    // History contains living-person information; the same owner/editor boundary
    // as the history endpoints applies even though this response is aggregated.
    await treeAccess(ctx.session.user.id, input.treeId, 'write');
    const rows = await db.select({ userId: treeHistory.userId, actorName: treeHistory.actorName,
      name: user.name, source: treeHistory.source, operation: treeHistory.operation,
      before: treeHistory.before, after: treeHistory.after }).from(treeHistory)
      .leftJoin(user, eq(user.id, treeHistory.userId)).where(eq(treeHistory.treeId, input.treeId)).orderBy(treeHistory.revision);
    const contributors = new Map<string, Contributor>();
    const seen = new Set<string>();
    let excludedImportedRevisions = 0;
    for (let offset = 0; offset < rows.length; offset += 50) {
      const batch = rows.slice(offset, offset + 50);
      const states = await loadHistoryStates(db, input.treeId, batch.flatMap(row => [row.before, row.after]));
      for (let index = 0; index < batch.length; index++) {
        const row = batch[index]!;
        for (const id of personIds(states[index * 2] ?? null)) seen.add(id);
        const afterIds = personIds(states[index * 2 + 1] ?? null);
        if (row.source === 'import') excludedImportedRevisions++;
        if (row.source === 'web' || row.source === 'mcp') {
          const key = row.userId ?? 'former-contributors';
          const contributor = contributors.get(key) ?? { userId: row.userId,
            name: row.userId ? row.name || row.actorName : 'Former contributors', peopleAdded: 0, revisions: 0 };
          contributor.revisions++;
          if (!['restore_revision', 'undo_change'].includes(row.operation)) contributor.peopleAdded += new Set(afterIds.filter(id => !seen.has(id))).size;
          contributors.set(key, contributor);
        }
        for (const id of afterIds) seen.add(id);
      }
    }
    return { contributors: [...contributors.values()].sort((a, b) => b.peopleAdded - a.peopleAdded || a.name.localeCompare(b.name) || String(a.userId).localeCompare(String(b.userId))),
      recordedRevisions: rows.length, excludedImportedRevisions };
  }),
});

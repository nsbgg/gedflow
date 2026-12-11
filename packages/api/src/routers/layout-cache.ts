import { db } from "@gedflow/db";
import { layoutPosition, layoutSnapshot } from "@gedflow/db/schema/genealogy";
import { and, count, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { TRPCError } from '@trpc/server';
import { consumeRequestBudget } from "../services/request-limit";
import { treeAccess } from '../services/tree-access';
import { publicProcedure, router } from "../index";

const keySchema = z.object({
  sessionId: z.string().uuid(),
  treeKey: z.string().min(1).max(200),
  dataSignature: z.string().min(1).max(128),
  settingsSignature: z.string().min(1).max(128),
  engineVersion: z.string().min(1).max(80),
});
const cacheInput = keySchema.extend({
  layout: z.record(z.string(), z.unknown()),
}).superRefine((value, ctx) => {
  if (Buffer.byteLength(JSON.stringify(value.layout), "utf8") > 5_000_000) {
    ctx.addIssue({ code: "custom", message: "Layout cache snapshot is too large", path: ["layout"] });
  }
});

type Connection = Parameters<Parameters<typeof db.transaction>[0]>[0];
async function accessibleTreeId(treeKey: string, userId: string, connection: Connection) {
  try {
    // A snapshot can include living people and private metadata. Viewers must
    // compute their own filtered view and never receive the full saved layout.
    const { tree } = await treeAccess(userId, treeKey.slice('account:'.length), 'write', connection);
    return tree.ownerUserId && !tree.isTemporary ? tree.id : null;
  } catch (error) {
    if (error instanceof TRPCError && error.code === 'NOT_FOUND') return null;
    throw error;
  }
}

export async function pruneExpiredLayoutSnapshots(_now = new Date()) {
  // Retained for older maintenance callers. Account layouts now live with the
  // tree and are removed by its FK cascade, never by a session deadline.
}

export const layoutCacheRouter = router({
  load: publicProcedure.input(keySchema).query(async ({ ctx, input }) => {
    const userId = ctx.session?.user.id;
    if (!userId || !input.treeKey.startsWith('account:')) return null;
    consumeRequestBudget(`cache:${userId}`, 30);
    return db.transaction(async tx => {
      const treeId = await accessibleTreeId(input.treeKey, userId, tx);
      if (!treeId) return null;
      const [snapshot] = await tx.select({ layout: layoutSnapshot.layout }).from(layoutSnapshot).where(and(
        eq(layoutSnapshot.treeId, treeId), eq(layoutSnapshot.dataSignature, input.dataSignature),
        eq(layoutSnapshot.settingsSignature, input.settingsSignature), eq(layoutSnapshot.engineVersion, input.engineVersion),
      )).limit(1);
      return snapshot?.layout ?? null;
    });
  }),

  save: publicProcedure.input(cacheInput).mutation(async ({ ctx, input }) => {
    const userId = ctx.session?.user.id;
    if (!userId || !input.treeKey.startsWith('account:')) return { saved: false };
    consumeRequestBudget(`cache:${userId}`, 30);
    const now = new Date();
    const saved = await db.transaction(async (tx) => {
      const treeId = await accessibleTreeId(input.treeKey, userId, tx);
      if (!treeId) return false;
      const [existing] = await tx.select({ id: layoutSnapshot.id, bytes: sql<number>`length(cast(${layoutSnapshot.layout} as blob))` }).from(layoutSnapshot).where(and(
        eq(layoutSnapshot.treeId, treeId), eq(layoutSnapshot.settingsSignature, input.settingsSignature),
        eq(layoutSnapshot.engineVersion, input.engineVersion),
      )).limit(1);
      const [usage] = await tx.select({ views: count(), bytes: sql<number>`coalesce(sum(length(cast(${layoutSnapshot.layout} as blob))),0)` })
        .from(layoutSnapshot).where(eq(layoutSnapshot.treeId, treeId));
      if (!existing && (usage?.views ?? 0) >= 64) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'This tree already has 64 saved layout views. Existing positioning remains available.' });
      }
      const projectedBytes = (usage?.bytes ?? 0) - (existing?.bytes ?? 0) + Buffer.byteLength(JSON.stringify(input.layout), 'utf8');
      // Preserve migrated snapshots even if their combined size already exceeds
      // the new budget, while permitting equal-size or smaller replacements.
      if (projectedBytes > 64_000_000 && (!existing || projectedBytes > (usage?.bytes ?? 0))) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'This tree has reached its 64 MB saved layout limit. Existing positioning remains available.' });
      }
      const values = { treeId, userId, treeKey: input.treeKey, sessionId: input.sessionId,
        dataSignature: input.dataSignature, settingsSignature: input.settingsSignature,
        engineVersion: input.engineVersion, layout: input.layout, lastActivityAt: now, expiresAt: null };
      const [snapshot] = await tx.insert(layoutSnapshot).values({ id: crypto.randomUUID(), ...values })
        .onConflictDoUpdate({ target: [layoutSnapshot.treeId, layoutSnapshot.settingsSignature, layoutSnapshot.engineVersion], set: values }).returning({ id: layoutSnapshot.id });
      const id = snapshot!.id;
      await tx.delete(layoutPosition).where(eq(layoutPosition.snapshotId, id));
      const nodes = Array.isArray(input.layout.nodes) ? input.layout.nodes : [];
      const seen = new Set<string>();
      const positions = nodes.slice(0, 10000).flatMap((node) => {
        if (!node || typeof node !== "object") return [];
        const item = node as { personId?: unknown; x?: unknown; y?: unknown };
        if (typeof item.personId !== "string" || item.personId.length > 200 || seen.has(item.personId)) return [];
        seen.add(item.personId);
        return typeof item.personId === "string" && typeof item.x === "number" && Number.isFinite(item.x)
          && typeof item.y === "number" && Number.isFinite(item.y)
          ? [{ snapshotId: id, personId: item.personId, x: item.x, y: item.y }] : [];
      });
      for (let offset = 0; offset < positions.length; offset += 400) {
        await tx.insert(layoutPosition).values(positions.slice(offset, offset + 400));
      }
      return true;
    });
    return { saved };
  }),
});

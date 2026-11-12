import { db } from "@gedflow/db";
import { genealogyTree, layoutPosition, layoutSnapshot } from "@gedflow/db/schema/genealogy";
import { and, eq, gt, isNull, lte, count, asc } from "drizzle-orm";
import { z } from "zod";
import { consumeRequestBudget } from "../services/request-limit";
import { publicProcedure, router } from "../index";

const ttlMs = 30 * 60 * 1000;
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

async function validateTreeAccess(treeKey: string, userId?: string) {
  if (!treeKey.startsWith("account:")) return false;
  if (!userId) return false;
  const id = treeKey.slice("account:".length);
  const [owned] = await db.select({ id: genealogyTree.id }).from(genealogyTree)
    .where(and(eq(genealogyTree.id, id), eq(genealogyTree.ownerUserId, userId))).limit(1);
  return Boolean(owned);
}

export async function pruneExpiredLayoutSnapshots(now = new Date()) {
  await db.delete(layoutSnapshot).where(lte(layoutSnapshot.expiresAt, now));
}

export const layoutCacheRouter = router({
  load: publicProcedure.input(keySchema).query(async ({ ctx, input }) => {
    const userId = ctx.session?.user.id;
    if (!(await validateTreeAccess(input.treeKey, userId))) return null;
    if (userId) consumeRequestBudget(`cache:${userId}`, 30);
    const now = new Date();
    await db.delete(layoutSnapshot).where(lte(layoutSnapshot.expiresAt, now));
    const [snapshot] = await db.select().from(layoutSnapshot).where(and(
      eq(layoutSnapshot.sessionId, input.sessionId), eq(layoutSnapshot.treeKey, input.treeKey),
      eq(layoutSnapshot.dataSignature, input.dataSignature), eq(layoutSnapshot.settingsSignature, input.settingsSignature),
      eq(layoutSnapshot.engineVersion, input.engineVersion), gt(layoutSnapshot.expiresAt, now),
      userId ? eq(layoutSnapshot.userId, userId) : isNull(layoutSnapshot.userId),
    )).limit(1);
    if (!snapshot) return null;
    await db.update(layoutSnapshot).set({ lastActivityAt: now, expiresAt: new Date(now.getTime() + ttlMs) })
      .where(eq(layoutSnapshot.id, snapshot.id));
    return snapshot.layout;
  }),

  save: publicProcedure.input(cacheInput).mutation(async ({ ctx, input }) => {
    const userId = ctx.session?.user.id;
    if (!(await validateTreeAccess(input.treeKey, userId))) return { saved: false };
    if (userId) consumeRequestBudget(`cache:${userId}`, 30);
    const now = new Date();
    await db.delete(layoutSnapshot).where(lte(layoutSnapshot.expiresAt, now));
    const [existing] = await db.select({ id: layoutSnapshot.id }).from(layoutSnapshot).where(and(
      eq(layoutSnapshot.treeKey, input.treeKey),
      userId ? eq(layoutSnapshot.userId, userId) : isNull(layoutSnapshot.userId),
    )).limit(1);
    const id = existing?.id ?? crypto.randomUUID();
    const saved = await db.transaction(async (tx) => {
      if (!existing) {
        const owned = await tx.select({ id: layoutSnapshot.id }).from(layoutSnapshot)
          .where(eq(layoutSnapshot.userId, userId!)).orderBy(asc(layoutSnapshot.lastActivityAt));
        for (const row of owned.slice(0, Math.max(0, owned.length - 19))) await tx.delete(layoutSnapshot).where(eq(layoutSnapshot.id, row.id));
        const [total] = await tx.select({ value: count() }).from(layoutSnapshot);
        if ((total?.value ?? 0) >= 1000) return false;
      }
      if (existing) {
        await tx.update(layoutSnapshot).set({
          sessionId: input.sessionId, dataSignature: input.dataSignature, settingsSignature: input.settingsSignature,
          engineVersion: input.engineVersion, layout: input.layout,
          lastActivityAt: now, expiresAt: new Date(now.getTime() + ttlMs),
        }).where(eq(layoutSnapshot.id, id));
        await tx.delete(layoutPosition).where(eq(layoutPosition.snapshotId, id));
      } else {
        await tx.insert(layoutSnapshot).values({
          id, userId: userId ?? null, treeKey: input.treeKey,
          sessionId: input.sessionId, dataSignature: input.dataSignature, settingsSignature: input.settingsSignature,
          engineVersion: input.engineVersion, layout: input.layout,
          lastActivityAt: now, expiresAt: new Date(now.getTime() + ttlMs),
        });
      }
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

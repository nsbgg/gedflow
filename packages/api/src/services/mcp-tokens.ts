import { createHash, randomBytes } from "node:crypto";
import { db } from "@gedflow/db";
import { mcpToken } from "@gedflow/db/schema/mcp";
import { and, desc, eq, gt, isNull, or } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

export const createTokenInput = z.object({
  name: z.string().trim().min(1).max(80),
  canWrite: z.boolean().default(false),
  expiresAt: z.number().int().positive().max(8_640_000_000_000_000).nullable(),
}).strict();

export function hashMcpToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

const metadata = {
  id: mcpToken.id, name: mcpToken.name, prefix: mcpToken.prefix,
  canWrite: mcpToken.canWrite, expiresAt: mcpToken.expiresAt,
  createdAt: mcpToken.createdAt, lastUsedAt: mcpToken.lastUsedAt,
};

export async function createMcpToken(userId: string, input: z.infer<typeof createTokenInput>) {
  const value = createTokenInput.parse(input);
  if (value.expiresAt !== null && value.expiresAt <= Date.now()) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Choose an expiration date in the future" });
  }
  const token = `gf_mcp_${randomBytes(32).toString("base64url")}`;
  const [created] = await db.insert(mcpToken).values({
    id: crypto.randomUUID(), userId, name: value.name,
    tokenHash: hashMcpToken(token), prefix: token.slice(0, 15),
    canWrite: value.canWrite, expiresAt: value.expiresAt === null ? null : new Date(value.expiresAt),
  }).returning(metadata);
  // The plaintext secret is deliberately returned only on creation.
  return { ...created!, token };
}

export function listMcpTokens(userId: string) {
  return db.select(metadata).from(mcpToken).where(eq(mcpToken.userId, userId)).orderBy(desc(mcpToken.createdAt));
}

export async function revokeMcpToken(userId: string, id: string) {
  const rows = await db.delete(mcpToken).where(and(eq(mcpToken.userId, userId), eq(mcpToken.id, id))).returning({ id: mcpToken.id });
  return { revoked: rows.length === 1 };
}

export async function authenticateMcpToken(token: string, write = false) {
  if (!/^gf_mcp_[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const now = new Date();
  const [record] = await db.select().from(mcpToken).where(and(
    eq(mcpToken.tokenHash, hashMcpToken(token)),
    or(isNull(mcpToken.expiresAt), gt(mcpToken.expiresAt, now)),
  )).limit(1);
  if (!record || (write && !record.canWrite)) return null;
  // Never cache authorization: deleting a token invalidates the next request.
  if (!record.lastUsedAt || now.getTime() - record.lastUsedAt.getTime() > 60_000) {
    await db.update(mcpToken).set({ lastUsedAt: now }).where(eq(mcpToken.id, record.id));
  }
  return { userId: record.userId, tokenId: record.id, tokenName: record.name, canWrite: record.canWrite };
}

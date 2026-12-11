import { randomBytes, createHash } from 'node:crypto';
import { db } from '@gedflow/db';
import { user } from '@gedflow/db/schema/auth';
import { treeInvitation, treeJoinRequest, treeMember } from '@gedflow/db/schema/genealogy';
import { and, count, eq, gt, isNull, lt, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { TRPCError } from '@trpc/server';
import { protectedProcedure, router } from '../index';
import { treeAccess } from '../services/tree-access';

const treeInput = z.object({ treeId: z.string().uuid() }).strict();
const role = z.enum(['viewer', 'editor']);
const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const invitationMetadata = { id: treeInvitation.id, role: treeInvitation.role, maxUsers: treeInvitation.maxUsers,
  approvedUsers: treeInvitation.approvedUsers, expiresAt: treeInvitation.expiresAt };
const reviewInput = treeInput.extend({ requestId: z.string().uuid() }).strict();
type Connection = Parameters<Parameters<typeof db.transaction>[0]>[0];
// The local SQLite driver shares one connection. Avoid interleaving sharing
// transactions; capacity remains guarded in SQL for other API processes too.
let transactionTail = Promise.resolve();
function sharingTransaction<T>(work: (tx: Connection) => Promise<T>): Promise<T> {
  const result = transactionTail.then(() => db.transaction(work));
  transactionTail = result.then(() => undefined, () => undefined);
  return result;
}
type RequestState = { requestId?: string; status: 'pending' | 'approved' | 'rejected' | 'revoked'; treeId?: string; role?: 'owner' | 'editor' | 'viewer' };
const unavailable = () => new TRPCError({ code: 'FORBIDDEN', message: 'This invitation is unavailable, expired, revoked or full. Ask the owner for a new link.' });
async function memberRole(tx: Connection, treeId: string, userId: string) {
  try { return (await treeAccess(userId, treeId, 'read', tx)).role; }
  catch (error) { if (error instanceof TRPCError && error.code === 'NOT_FOUND') return null; throw error; }
}
async function invalidateRequests(tx: Connection, treeId: string, userId: string, includeApproved = false) {
  await tx.update(treeJoinRequest).set({ status: 'revoked', reviewedAt: new Date() }).where(and(
    eq(treeJoinRequest.treeId, treeId), eq(treeJoinRequest.userId, userId),
    ...(includeApproved ? [] : [eq(treeJoinRequest.status, 'pending')]),
  ));
}
async function requestState(tx: Connection, request: typeof treeJoinRequest.$inferSelect): Promise<RequestState> {
  if (request.status === 'approved') {
    const currentRole = await memberRole(tx, request.treeId, request.userId);
    return currentRole ? { requestId: request.id, status: 'approved', treeId: request.treeId, role: currentRole }
      : { requestId: request.id, status: 'revoked' };
  }
  if (request.status !== 'pending') return { requestId: request.id, status: request.status };
  const [invitation] = await tx.select().from(treeInvitation).where(eq(treeInvitation.id, request.invitationId)).limit(1);
  return { requestId: request.id, status: !invitation || invitation.revokedAt || invitation.expiresAt <= new Date() ? 'revoked' : 'pending' };
}

export const sharingRouter = router({
  list: protectedProcedure.input(treeInput).query(async ({ ctx, input }) => {
    await treeAccess(ctx.session.user.id, input.treeId, 'owner');
    return {
      members: await db.select({ userId: user.id, name: user.name, email: user.email, role: treeMember.role }).from(treeMember)
        .innerJoin(user, eq(user.id, treeMember.userId)).where(eq(treeMember.treeId, input.treeId)),
      invitations: await db.select(invitationMetadata).from(treeInvitation).where(and(eq(treeInvitation.treeId, input.treeId), gt(treeInvitation.expiresAt, new Date()), isNull(treeInvitation.revokedAt))),
      requests: await db.select({ id: treeJoinRequest.id, invitationId: treeJoinRequest.invitationId, userId: user.id, name: user.name,
        email: user.email, role: treeInvitation.role, status: treeJoinRequest.status, createdAt: treeJoinRequest.createdAt })
        .from(treeJoinRequest).innerJoin(user, eq(user.id, treeJoinRequest.userId))
        .innerJoin(treeInvitation, eq(treeInvitation.id, treeJoinRequest.invitationId))
        .where(and(eq(treeJoinRequest.treeId, input.treeId), eq(treeJoinRequest.status, 'pending'), gt(treeInvitation.expiresAt, new Date()), isNull(treeInvitation.revokedAt))),
    };
  }),
  invite: protectedProcedure.input(treeInput.extend({ role, maxUsers: z.number().int().min(1).max(1000).default(1) }).strict())
    .mutation(async ({ ctx, input }) => sharingTransaction(async tx => {
      await treeAccess(ctx.session.user.id, input.treeId, 'owner', tx);
      const [active] = await tx.select({ total: count() }).from(treeInvitation).where(and(eq(treeInvitation.treeId, input.treeId), gt(treeInvitation.expiresAt, new Date()), isNull(treeInvitation.revokedAt)));
      if ((active?.total ?? 0) >= 30) throw new TRPCError({ code: 'TOO_MANY_REQUESTS', message: 'Revoke an invitation before adding another.' });
      const token = randomBytes(32).toString('base64url');
      const [invitation] = await tx.insert(treeInvitation).values({ id: crypto.randomUUID(), treeId: input.treeId, createdBy: ctx.session.user.id,
        // Kept only for migration compatibility; new links have no email binding.
        email: '', role: input.role, maxUsers: input.maxUsers, tokenHash: hash(token), expiresAt: new Date(Date.now() + 7 * 86400_000) }).returning(invitationMetadata);
      return { ...invitation!, token };
    })),
  accept: protectedProcedure.input(z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }).strict())
    .mutation(async ({ ctx, input }): Promise<RequestState> => sharingTransaction(async tx => {
      const [person] = await tx.select().from(user).where(eq(user.id, ctx.session.user.id));
      if (!person?.emailVerified) throw new TRPCError({ code: 'FORBIDDEN', message: 'Sign in with a verified email address to request access.' });
      const [invite] = await tx.select().from(treeInvitation).where(eq(treeInvitation.tokenHash, hash(input.token))).limit(1);
      if (!invite) throw unavailable();
      const currentRole = await memberRole(tx, invite.treeId, person.id);
      if (currentRole) return { status: 'approved', treeId: invite.treeId, role: currentRole };
      const [existing] = await tx.select().from(treeJoinRequest).where(and(eq(treeJoinRequest.invitationId, invite.id), eq(treeJoinRequest.userId, person.id))).limit(1);
      if (existing) return requestState(tx, existing);
      if (invite.revokedAt || invite.expiresAt <= new Date() || invite.approvedUsers >= invite.maxUsers) throw unavailable();
      await treeAccess(invite.createdBy, invite.treeId, 'owner', tx);
      const [pending] = await tx.select({ total: count() }).from(treeJoinRequest).where(and(eq(treeJoinRequest.invitationId, invite.id), eq(treeJoinRequest.status, 'pending')));
      if ((pending?.total ?? 0) >= 1000) throw new TRPCError({ code: 'TOO_MANY_REQUESTS', message: 'This invitation has too many pending requests. Ask the owner to review them.' });
      const [request] = await tx.insert(treeJoinRequest).values({ id: crypto.randomUUID(), treeId: invite.treeId, invitationId: invite.id, userId: person.id })
        .onConflictDoNothing({ target: [treeJoinRequest.invitationId, treeJoinRequest.userId] }).returning();
      if (request) return { requestId: request.id, status: 'pending' };
      const [duplicate] = await tx.select().from(treeJoinRequest).where(and(eq(treeJoinRequest.invitationId, invite.id), eq(treeJoinRequest.userId, person.id))).limit(1);
      return requestState(tx, duplicate!);
    })),
  requestStatus: protectedProcedure.input(z.object({ requestId: z.string().uuid() }).strict())
    .query(({ ctx, input }) => sharingTransaction(async tx => {
      const [request] = await tx.select().from(treeJoinRequest).where(and(eq(treeJoinRequest.id, input.requestId), eq(treeJoinRequest.userId, ctx.session.user.id))).limit(1);
      if (!request) throw new TRPCError({ code: 'NOT_FOUND', message: 'Request not found.' });
      return requestState(tx, request);
    })),
  approveRequest: protectedProcedure.input(reviewInput).mutation(({ ctx, input }) => sharingTransaction(async tx => {
    await treeAccess(ctx.session.user.id, input.treeId, 'owner', tx);
    const [request] = await tx.select().from(treeJoinRequest).where(and(eq(treeJoinRequest.id, input.requestId), eq(treeJoinRequest.treeId, input.treeId))).limit(1);
    if (!request) throw new TRPCError({ code: 'NOT_FOUND', message: 'Request not found.' });
    if (request.status === 'approved') return requestState(tx, request);
    if (request.status !== 'pending') throw new TRPCError({ code: 'BAD_REQUEST', message: 'This request is no longer pending.' });
    const [person] = await tx.select().from(user).where(eq(user.id, request.userId));
    const [invite] = await tx.select().from(treeInvitation).where(and(eq(treeInvitation.id, request.invitationId), eq(treeInvitation.treeId, input.treeId))).limit(1);
    if (!person?.emailVerified || !invite || invite.revokedAt || invite.expiresAt <= new Date()) throw unavailable();
    const currentRole = await memberRole(tx, input.treeId, request.userId);
    if (!currentRole) {
      const [capacity] = await tx.update(treeInvitation).set({ approvedUsers: sql`${treeInvitation.approvedUsers} + 1` }).where(and(
        eq(treeInvitation.id, invite.id), isNull(treeInvitation.revokedAt), gt(treeInvitation.expiresAt, new Date()), lt(treeInvitation.approvedUsers, treeInvitation.maxUsers),
      )).returning({ id: treeInvitation.id });
      if (!capacity) throw unavailable();
      await tx.insert(treeMember).values({ treeId: input.treeId, userId: request.userId, role: invite.role });
    }
    await tx.update(treeJoinRequest).set({ status: 'approved', reviewedAt: new Date() }).where(eq(treeJoinRequest.id, request.id));
    return { requestId: request.id, status: 'approved' as const, treeId: input.treeId, role: currentRole ?? invite.role };
  })),
  rejectRequest: protectedProcedure.input(reviewInput).mutation(({ ctx, input }) => sharingTransaction(async tx => {
    await treeAccess(ctx.session.user.id, input.treeId, 'owner', tx);
    const [request] = await tx.select().from(treeJoinRequest).where(and(eq(treeJoinRequest.id, input.requestId), eq(treeJoinRequest.treeId, input.treeId))).limit(1);
    if (!request) throw new TRPCError({ code: 'NOT_FOUND', message: 'Request not found.' });
    if (request.status !== 'pending' && request.status !== 'rejected') throw new TRPCError({ code: 'BAD_REQUEST', message: 'This request is no longer pending.' });
    await tx.update(treeJoinRequest).set({ status: 'rejected', reviewedAt: new Date() }).where(eq(treeJoinRequest.id, request.id));
    return { rejected: true };
  })),
  revokeInvitation: protectedProcedure.input(treeInput.extend({ id: z.string().uuid() }).strict()).mutation(async ({ ctx, input }) => sharingTransaction(async tx => {
    await treeAccess(ctx.session.user.id, input.treeId, 'owner', tx);
    await tx.update(treeInvitation).set({ revokedAt: new Date() }).where(and(eq(treeInvitation.id, input.id), eq(treeInvitation.treeId, input.treeId)));
    await tx.update(treeJoinRequest).set({ status: 'revoked', reviewedAt: new Date() }).where(and(eq(treeJoinRequest.invitationId, input.id), eq(treeJoinRequest.treeId, input.treeId), eq(treeJoinRequest.status, 'pending')));
    return { revoked: true };
  })),
  changeRole: protectedProcedure.input(treeInput.extend({ userId: z.string().min(1), role }).strict()).mutation(async ({ ctx, input }) => sharingTransaction(async tx => {
    const { tree } = await treeAccess(ctx.session.user.id, input.treeId, 'owner', tx);
    if (input.userId === tree.ownerUserId) throw new TRPCError({ code: 'BAD_REQUEST', message: 'The owner role cannot be changed.' });
    await invalidateRequests(tx, input.treeId, input.userId);
    await tx.update(treeMember).set({ role: input.role }).where(and(eq(treeMember.treeId, input.treeId), eq(treeMember.userId, input.userId)));
    return { updated: true };
  })),
  removeMember: protectedProcedure.input(treeInput.extend({ userId: z.string().min(1) }).strict()).mutation(async ({ ctx, input }) => sharingTransaction(async tx => {
    const { tree } = await treeAccess(ctx.session.user.id, input.treeId, 'owner', tx);
    if (input.userId === tree.ownerUserId) throw new TRPCError({ code: 'BAD_REQUEST', message: 'The owner role cannot be changed.' });
    await invalidateRequests(tx, input.treeId, input.userId, true);
    await tx.delete(treeMember).where(and(eq(treeMember.treeId, input.treeId), eq(treeMember.userId, input.userId), ne(treeMember.userId, tree.ownerUserId!)));
    return { revoked: true };
  })),
});

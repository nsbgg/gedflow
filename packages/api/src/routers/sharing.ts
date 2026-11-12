import { randomBytes, createHash } from 'node:crypto';
import { db } from '@gedflow/db';
import { user } from '@gedflow/db/schema/auth';
import { treeInvitation, treeMember } from '@gedflow/db/schema/genealogy';
import { and, eq, gt, ne } from 'drizzle-orm';
import { z } from 'zod';
import { TRPCError } from '@trpc/server';
import { protectedProcedure, router } from '../index';
import { treeAccess } from '../services/tree-access';

const treeInput = z.object({ treeId: z.string().uuid() }).strict();
const role = z.enum(['viewer', 'editor']);
const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const invitationMetadata = { id: treeInvitation.id, email: treeInvitation.email, role: treeInvitation.role, expiresAt: treeInvitation.expiresAt };
async function revokeMemberInvitations(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], treeId: string, userId: string) {
  const [member] = await tx.select({ email: user.email }).from(user).where(eq(user.id, userId));
  if (member) await tx.delete(treeInvitation).where(and(eq(treeInvitation.treeId, treeId), eq(treeInvitation.email, member.email.toLowerCase())));
}
export const sharingRouter = router({
  list: protectedProcedure.input(treeInput).query(async ({ ctx, input }) => {
    await treeAccess(ctx.session.user.id, input.treeId, 'owner');
    return {
      members: await db.select({ userId: user.id, name: user.name, email: user.email, role: treeMember.role }).from(treeMember)
        .innerJoin(user, eq(user.id, treeMember.userId)).where(eq(treeMember.treeId, input.treeId)),
      invitations: await db.select(invitationMetadata).from(treeInvitation).where(and(eq(treeInvitation.treeId, input.treeId), gt(treeInvitation.expiresAt, new Date()))),
    };
  }),
  invite: protectedProcedure.input(treeInput.extend({ email: z.email().max(254).transform(value => value.trim().toLowerCase()), role }))
    .mutation(async ({ ctx, input }) => db.transaction(async tx => {
      const { tree } = await treeAccess(ctx.session.user.id, input.treeId, 'owner', tx);
      const [owner] = await tx.select({ email: user.email }).from(user).where(eq(user.id, ctx.session.user.id));
      if (owner?.email.toLowerCase() === input.email) throw new TRPCError({ code: 'BAD_REQUEST', message: 'You already own this tree.' });
      const pending = await tx.select({ id: treeInvitation.id }).from(treeInvitation).where(and(eq(treeInvitation.treeId, tree.id), gt(treeInvitation.expiresAt, new Date())));
      if (pending.length >= 30) throw new TRPCError({ code: 'TOO_MANY_REQUESTS', message: 'Revoke an invitation before adding another.' });
      await tx.delete(treeInvitation).where(and(eq(treeInvitation.treeId, tree.id), eq(treeInvitation.email, input.email)));
      const token = randomBytes(32).toString('base64url');
      const [invitation] = await tx.insert(treeInvitation).values({ id: crypto.randomUUID(), treeId: tree.id, createdBy: ctx.session.user.id,
        email: input.email, role: input.role, tokenHash: hash(token), expiresAt: new Date(Date.now() + 7 * 86400_000) }).returning(invitationMetadata);
      return { ...invitation!, token };
    })),
  accept: protectedProcedure.input(z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }).strict())
    .mutation(async ({ ctx, input }) => db.transaction(async tx => {
      const [person] = await tx.select().from(user).where(eq(user.id, ctx.session.user.id));
      const [invite] = await tx.select().from(treeInvitation).where(and(eq(treeInvitation.tokenHash, hash(input.token)), gt(treeInvitation.expiresAt, new Date())));
      if (!person?.emailVerified || !invite || person.email.toLowerCase() !== invite.email) throw new TRPCError({ code: 'FORBIDDEN', message: 'Use the invited account with a verified email address and a valid invitation.' });
      await treeAccess(invite.createdBy, invite.treeId, 'owner', tx);
      await tx.insert(treeMember).values({ treeId: invite.treeId, userId: person.id, role: invite.role })
        .onConflictDoUpdate({ target: [treeMember.treeId, treeMember.userId], set: { role: invite.role } });
      await tx.delete(treeInvitation).where(eq(treeInvitation.id, invite.id));
      return { treeId: invite.treeId, role: invite.role };
    })),
  revokeInvitation: protectedProcedure.input(treeInput.extend({ id: z.string().uuid() })).mutation(async ({ ctx, input }) => db.transaction(async tx => {
    await treeAccess(ctx.session.user.id, input.treeId, 'owner', tx);
    await tx.delete(treeInvitation).where(and(eq(treeInvitation.id, input.id), eq(treeInvitation.treeId, input.treeId)));
    return { revoked: true };
  })),
  changeRole: protectedProcedure.input(treeInput.extend({ userId: z.string().min(1), role })).mutation(async ({ ctx, input }) => db.transaction(async tx => {
    const { tree } = await treeAccess(ctx.session.user.id, input.treeId, 'owner', tx);
    if (input.userId === tree.ownerUserId) throw new TRPCError({ code: 'BAD_REQUEST', message: 'The owner role cannot be changed.' });
    await revokeMemberInvitations(tx, input.treeId, input.userId);
    await tx.update(treeMember).set({ role: input.role }).where(and(eq(treeMember.treeId, input.treeId), eq(treeMember.userId, input.userId)));
    return { updated: true };
  })),
  removeMember: protectedProcedure.input(treeInput.extend({ userId: z.string().min(1) })).mutation(async ({ ctx, input }) => db.transaction(async tx => {
    const { tree } = await treeAccess(ctx.session.user.id, input.treeId, 'owner', tx);
    if (input.userId === tree.ownerUserId) throw new TRPCError({ code: 'BAD_REQUEST', message: 'The owner role cannot be changed.' });
    await revokeMemberInvitations(tx, input.treeId, input.userId);
    await tx.delete(treeMember).where(and(eq(treeMember.treeId, input.treeId), eq(treeMember.userId, input.userId), ne(treeMember.userId, tree.ownerUserId!)));
    return { revoked: true };
  })),
});

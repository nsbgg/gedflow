import { z } from 'zod';
import { protectedProcedure, router } from '../index';
import { treeAccess } from '../services/tree-access';
import { selectCollaborativePerson } from '../services/collaboration';
import { canonicalDocument } from '../services/tree-document';
import { TRPCError } from '@trpc/server';

export const collaborationRouter = router({
  select: protectedProcedure.input(z.object({ treeId: z.string().uuid(), connectionId: z.string().uuid(), personId: z.string().min(1).max(300).nullable() }).strict())
    .mutation(async ({ ctx, input }) => {
      const { tree } = await treeAccess(ctx.session.user.id, input.treeId, 'write');
      if (input.personId && !canonicalDocument.parse(tree.data).people.some(person => person.id === input.personId)) throw new TRPCError({ code: 'NOT_FOUND' });
      return selectCollaborativePerson(input.connectionId, input.treeId, ctx.session.user.id, input.personId);
    }),
});

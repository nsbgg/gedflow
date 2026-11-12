import { initTRPC, TRPCError } from "@trpc/server";

import type { Context } from "./context";
import { signalCollaborationActivity } from './services/collaboration';
import { consumeRequestBudget } from './services/request-limit';

export const t = initTRPC.context<Context>().create();

export const router = t.router;

export const publicProcedure = t.procedure;

export const protectedProcedure = t.procedure.use(async ({ ctx, next, type, path, getRawInput }) => {
  if (!ctx.session) {
    throw new TRPCError({
      code: "UNAUTHORIZED",
      message: "Authentication required",
      cause: "No session",
    });
  }
  if (type === 'mutation') {
    consumeRequestBudget('mutation:' + ctx.session.user.id, 240);
    if (path.startsWith('sharing.')) consumeRequestBudget('sharing:' + ctx.session.user.id, 30);
    if (path.startsWith('collaboration.')) consumeRequestBudget('selection:' + ctx.session.user.id, 120);
  }
  const input = type === 'mutation' ? await getRawInput() : null;
  const result = await next({
    ctx: {
      ...ctx,
      session: ctx.session,
    },
  });
  if (type === 'mutation' && result.ok && input && typeof input === 'object') {
    const treeId = 'treeId' in input ? input.treeId : path.startsWith('tree.') && 'id' in input ? input.id : null;
    if (typeof treeId === 'string') signalCollaborationActivity(treeId);
  }
  return result;
});

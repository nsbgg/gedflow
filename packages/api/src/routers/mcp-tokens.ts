import { z } from "zod";
import { protectedProcedure, router } from "../index";
import { createMcpToken, createTokenInput, listMcpTokens, revokeMcpToken } from "../services/mcp-tokens";

export const mcpTokensRouter = router({
  list: protectedProcedure.query(({ ctx }) => listMcpTokens(ctx.session.user.id)),
  create: protectedProcedure.input(createTokenInput).mutation(({ ctx, input }) => createMcpToken(ctx.session.user.id, input)),
  revoke: protectedProcedure.input(z.object({ id: z.string().uuid() }).strict())
    .mutation(({ ctx, input }) => revokeMcpToken(ctx.session.user.id, input.id)),
});

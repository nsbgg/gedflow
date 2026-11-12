import { protectedProcedure, publicProcedure, router } from "../index";
import { treeRouter } from "./tree";
import { layoutCacheRouter } from "./layout-cache";
import { mcpTokensRouter } from "./mcp-tokens";
import { accountRouter } from './account';

export const appRouter = router({
  healthCheck: publicProcedure.query(() => {
    return "OK";
  }),
  privateData: protectedProcedure.query(({ ctx }) => {
    return {
      message: "This is private",
      user: ctx.session.user,
    };
  }),
  tree: treeRouter,
  layoutCache: layoutCacheRouter,
  mcpTokens: mcpTokensRouter,
  account: accountRouter,
});
export type AppRouter = typeof appRouter;

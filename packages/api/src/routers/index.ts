import { protectedProcedure, publicProcedure, router } from "../index";
import { treeRouter } from "./tree";
import { layoutCacheRouter } from "./layout-cache";
import { mcpTokensRouter } from "./mcp-tokens";
import { accountRouter } from './account';
import { sharingRouter } from './sharing';
import { collaborationRouter } from './collaboration';
import { statisticsRouter } from './statistics';
import { geocodingRouter } from './geocoding';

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
  sharing: sharingRouter,
  collaboration: collaborationRouter,
  statistics: statisticsRouter,
  geocoding: geocodingRouter,
});
export type AppRouter = typeof appRouter;

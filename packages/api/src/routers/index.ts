import { protectedProcedure, publicProcedure, router } from "../index";
import { treeRouter } from "./tree";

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
});
export type AppRouter = typeof appRouter;

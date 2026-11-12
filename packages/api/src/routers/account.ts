import { z } from 'zod';
import { protectedProcedure, router } from '../index';
import { confirmAccountPassword, deleteAccountData, exportAccountData } from '../services/account-data';

const confirmation = z.object({ password: z.string().min(1).max(128) }).strict();
const confirmed = protectedProcedure.input(confirmation).use(async ({ ctx, input, next }) => {
  await confirmAccountPassword(ctx.session.user.id, input.password, ctx.headers);
  return next();
});
export const accountRouter = router({
  export: confirmed.mutation(({ ctx }) => exportAccountData(ctx.session.user.id)),
  delete: protectedProcedure.input(confirmation.extend({ confirmation: z.literal('DELETE') }))
    .mutation(async ({ ctx, input }) => {
      await confirmAccountPassword(ctx.session.user.id, input.password, ctx.headers);
      return deleteAccountData(ctx.session.user.id);
    }),
});

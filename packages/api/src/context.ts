import { auth } from "@gedflow/auth";
import type { CreateExpressContextOptions } from "@trpc/server/adapters/express";
import { fromNodeHeaders } from "../../../apps/server/node_modules/better-auth/dist/integrations/node.mjs";

export async function createContext(opts: CreateExpressContextOptions) {
  const session = await auth.api.getSession({
    headers: fromNodeHeaders(opts.req.headers),
  });
  return {
    auth: null,
    session,
    headers: fromNodeHeaders(opts.req.headers),
  };
}

export type Context = Awaited<ReturnType<typeof createContext>>;

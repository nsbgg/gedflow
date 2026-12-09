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
    // Express resolves trusted proxies; never accept an identity header directly.
    clientAddress: opts.req.ip || opts.req.socket.remoteAddress || 'unknown',
  };
}

// Non-HTTP callers may lack a network address. Public geocoding treats those
// callers as one restricted unknown client, never as an unrestricted caller.
export type Context = Omit<Awaited<ReturnType<typeof createContext>>, 'clientAddress'> & { clientAddress?: string };

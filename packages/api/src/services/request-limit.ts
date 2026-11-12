import { TRPCError } from '@trpc/server';

/** Bounded, process-local budgets. Multi-replica deployments also need an edge limiter. */
const windows = new Map<string, { count: number; expires: number }>();
export function consumeRequestBudget(key: string, limit: number, windowMs = 60_000, now = Date.now()) {
  for (const [id, window] of windows) if (window.expires <= now) windows.delete(id);
  const window = windows.get(key);
  if ((!window && windows.size >= 10_000) || (window && window.count >= limit)) {
    throw new TRPCError({ code: 'TOO_MANY_REQUESTS', message: 'Too many requests. Please try again shortly.' });
  }
  if (window) window.count++;
  else windows.set(key, { count: 1, expires: now + windowMs });
}

import type { z } from 'zod';

/** Validate untyped HTTP JSON at the integration-test boundary. */
export async function readJson<Schema extends z.ZodType>(response: { json(): Promise<unknown> }, schema: Schema): Promise<z.output<Schema>> {
  return schema.parse(await response.json());
}

/** Bun's fetch also exposes preconnect; retain that member on HTTP test doubles. */
export function mockFetch(implementation: (...args: Parameters<typeof fetch>) => Promise<Response>): typeof fetch {
  return Object.assign(implementation, { preconnect: fetch.preconnect });
}

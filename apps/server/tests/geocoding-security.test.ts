import { afterAll, beforeAll, expect, test } from 'bun:test';
import express from 'express';
import { createExpressMiddleware } from '@trpc/server/adapters/express';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const directory = mkdtempSync(join(tmpdir(), 'gedflow-geocoding-security-'));
process.env.DATABASE_URL = `file:${join(directory, 'test.db').replaceAll('\\', '/')}`;
process.env.BETTER_AUTH_SECRET = 'synthetic-geocoding-test-not-used-in-production-12345';
process.env.BETTER_AUTH_URL = 'http://localhost:3000';
process.env.CORS_ORIGIN = 'http://localhost:3001';
process.env.NODE_ENV = 'test';
const { db } = await import('@gedflow/db');
const { createContext } = await import('@gedflow/api/context');
const { router } = await import('@gedflow/api');
const { geocodingRouter } = await import('@gedflow/api/routers/geocoding');
const { createPlaceGeocoder, placeGeocoder } = await import('@gedflow/api/services/place-geocoding');

beforeAll(async () => {
  const migrations = new URL('../../../packages/db/src/migrations/', import.meta.url);
  for (const file of readdirSync(migrations).filter(name => name.endsWith('.sql')).sort()) {
    await db.$client.executeMultiple(readFileSync(new URL(file, migrations), 'utf8'));
  }
});
afterAll(() => {
  db.$client.close();
  try { rmSync(directory, { recursive: true, force: true }); }
  catch (error) { if (!['EBUSY', 'EPERM'].includes((error as NodeJS.ErrnoException).code || '')) throw error; }
});

for (const trusted of [false, ['loopback']] as const) {
  test(`public geocoding cannot rotate identity through forged headers (trusted proxy: ${Boolean(trusted)})`, async () => {
    let time = 0;
    let misses = 0;
    const geocoder = createPlaceGeocoder({ now: () => time, sleep: async milliseconds => { time += milliseconds; },
      onMiss: () => { misses++; }, fetch: (async () => Response.json([])) as unknown as typeof fetch });
    const originalSearch = placeGeocoder.search, originalReverse = placeGeocoder.reverse;
    const identities: string[] = [];
    placeGeocoder.search = (query, caller) => { identities.push(caller?.ip || 'missing'); return geocoder.search(query, caller); };
    placeGeocoder.reverse = (lat, lon, caller) => geocoder.reverse(lat, lon, caller);
    const app = express(); app.set('trust proxy', trusted);
    app.use('/trpc', createExpressMiddleware({ router: router({ geocoding: geocodingRouter }), createContext }));
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>(resolve => server.once('listening', resolve));
    const endpoint = `http://127.0.0.1:${(server.address() as { port: number }).port}/trpc/geocoding.`;
    const search = (query: string, index: number, extra: Record<string, unknown> = {}) => fetch(endpoint + 'search?input=' + encodeURIComponent(JSON.stringify({ query, ...extra })), {
      headers: { 'x-gedflow-client-ip': `198.51.100.${index}`, 'x-forwarded-for': `192.0.2.${index}, 203.0.113.4`, 'cf-connecting-ip': `198.51.100.${index}`, 'x-user-id': `fake-${index}` },
    });
    try {
      for (let index = 0; index < 30; index++) expect((await search(`Place ${index}`, index)).status).toBe(200);
      const blocked = await search('New miss', 99);
      expect(blocked.status).toBe(429);
      expect(misses).toBe(30);
      expect(new Set(identities)).toEqual(new Set([trusted ? '203.0.113.4' : '127.0.0.1']));
      expect((await search('Place 0', 100)).status).toBe(200);
      const reverse = await fetch(endpoint + 'reverse?input=' + encodeURIComponent(JSON.stringify({ lat: 0, lon: 0 })), { headers: { 'x-forwarded-for': '192.0.2.1, 203.0.113.4' } });
      expect(reverse.status).toBe(429);
      expect((await search('Input identity', 101, { ip: '198.51.100.200' })).status).toBe(400);
      if (trusted) {
        const other = await fetch(endpoint + 'search?input=' + encodeURIComponent(JSON.stringify({ query: 'Other client' })), { headers: { 'x-forwarded-for': '203.0.113.5' } });
        expect(other.status).toBe(200);
      }
    } finally {
      placeGeocoder.search = originalSearch; placeGeocoder.reverse = originalReverse;
      server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });
}

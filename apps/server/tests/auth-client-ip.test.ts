import { expect, test } from 'bun:test';
import express from 'express';
import { setAuthClientIp } from '../src/auth-client-ip';
import { z } from 'zod';
import { readJson } from './helpers/typed-response';

const ipResponse = z.object({ ip: z.string() });

for (const trusted of [false, ['loopback']] as const) {
  test(`auth IP replaces forged headers (trusted proxy: ${Boolean(trusted)})`, async () => {
    const app = express();
    app.set('trust proxy', trusted);
    app.use(setAuthClientIp);
    app.get('/', (req, res) => res.json({ ip: req.headers['x-gedflow-client-ip'] }));
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>(resolve => server.once('listening', resolve));
    try {
      const address = server.address() as { port: number };
      const response = await fetch(`http://127.0.0.1:${address.port}`, { headers: {
        'x-gedflow-client-ip': '198.51.100.99',
        'x-forwarded-for': '192.0.2.50, 203.0.113.4',
        'cf-connecting-ip': '198.51.100.98',
      } });
      const { ip } = await readJson(response, ipResponse);
      // A trusted proxy's nearest untrusted hop wins, never the leftmost
      // attacker-supplied address. Without trust, use the TCP peer.
      expect(ip).toBe(trusted ? '203.0.113.4' : '127.0.0.1');
      const direct = await fetch(`http://127.0.0.1:${address.port}`);
      expect((await readJson(direct, ipResponse)).ip).toBe('127.0.0.1');
    } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
  });
}

import { createServer } from 'node:http';
import assert from 'node:assert/strict';
// @ts-ignore ws is a runtime dependency.
import WebSocket from 'ws';
import { attachLayoutWebSocketServer } from '../../src/layout-websocket';

const server = createServer();
attachLayoutWebSocketServer(server, { idleMs: 400, uploadMs: 500 });
await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
const url = `ws://127.0.0.1:${(server.address() as any).port}/layout`;
const clients: any[] = [];
const connect = (origin?: string) => new Promise<any>((resolve, reject) => {
  const ws = new WebSocket(url, origin ? { origin } : {}); clients.push(ws);
  ws.once('open', () => resolve(ws));
  ws.once('error', reject);
});
const denied = (origin: string | undefined, status: number) => new Promise<void>((resolve, reject) => {
  const ws = new WebSocket(url, origin ? { origin } : {}); clients.push(ws);
  ws.once('unexpected-response', (_req: unknown, res: any) => { res.resume(); ws.terminate(); try { assert.equal(res.statusCode, status); resolve(); } catch (error) { reject(error); } });
  ws.on('error', () => {});
  ws.once('open', () => reject(new Error('Unexpected upgrade')));
});
const closed = (ws: any) => new Promise<void>(resolve => ws.once('close', () => resolve()));
try {
  await denied(undefined, 403);
  await denied('https://foreign.example', 403);
  const first = await connect('http://localhost:3001'); const a = closed(first);
  const second = await connect('http://localhost:3001'); const b = closed(second);
  await denied('http://localhost:3001', 429);
  await Promise.all([a, b]);
  const recovered = await connect('http://localhost:3001');
  const done = closed(recovered);
  recovered.send(JSON.stringify({ type: 'gedcom', requestId: 'upload', options: { main_id: 'a', show_all_people: true, layout_mode: 'fast', ancestry_depth: 2, progeny_depth: 2, node_separation: 100, level_separation: 100, fallback_to_fast: true } }));
  await done;
  console.log('origin, peer quota, idle recovery and upload deadline passed');
} finally {
  for (const ws of clients) ws.terminate();
  server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve()));
}

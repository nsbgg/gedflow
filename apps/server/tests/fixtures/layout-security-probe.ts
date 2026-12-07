import { createServer } from 'node:http';
import assert from 'node:assert/strict';
// @ts-ignore ws is a runtime dependency.
import WebSocket from 'ws';
import { attachLayoutWebSocketServer } from '../../src/layout-websocket';

const server = createServer();
const workers: FakeWorker[] = [];
class FakeWorker {
  onmessage: any = null;
  onerror: any = null;
  current: any;
  constructor() { workers.push(this); }
  postMessage(message: any) { this.current = message; }
  terminate() {}
}
Object.assign(globalThis, { Worker: FakeWorker });
// Exercise the production two-minute deadline without a two-minute test.
const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = ((callback: any, ms: number, ...args: any[]) =>
  realSetTimeout(callback, ms === 120_000 ? 200 : ms, ...args)) as typeof setTimeout;
attachLayoutWebSocketServer(server, { idleMs: 400, uploadMs: 500, heartbeatMs: 30 });
await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
const url = `ws://127.0.0.1:${(server.address() as any).port}/layout`;
const clients: any[] = [];
const connect = (origin?: string, autoPong = true) => new Promise<any>((resolve, reject) => {
  const ws = new WebSocket(url, { ...(origin ? { origin } : {}), autoPong }); clients.push(ws);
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
  const calculating = await connect('http://localhost:3001');
  let pings = 0;
  calculating.on('ping', () => pings++);
  const options = { main_id: 'qa', show_all_people: true, layout_mode: 'detailed', ancestry_depth: 30, progeny_depth: 30, node_separation: 212, level_separation: 150, fallback_to_fast: false };
  calculating.send(JSON.stringify({ type: 'layout', requestId: 'long-layout',
    data: Array.from({ length: 401 }, (_, i) => ({ id: i ? `qa-${i}` : 'qa', data: {}, rels: {} })), options }));
  await new Promise(resolve => setTimeout(resolve, 650));
  assert.equal(calculating.readyState, WebSocket.OPEN, 'Large layouts must survive the former calculation deadline');
  assert.ok(pings >= 2, 'Active calculations must keep proxy connections alive');
  const completed = new Promise<any>(resolve => calculating.once('message', (raw: any) => resolve(JSON.parse(raw.toString()))));
  const worker = workers.at(-1)!;
  worker.onmessage({ data: { type: 'complete', requestId: worker.current.requestId } });
  assert.equal((await completed).requestId, 'long-layout');
  const calculationClosed = closed(calculating); calculating.close(); await calculationClosed;
  const disconnected = await connect('http://localhost:3001', false);
  const disconnectedClosed = closed(disconnected);
  disconnected.send(JSON.stringify({ type: 'layout', requestId: 'no-pong', data: [{ id: 'qa', data: {}, rels: {} }], options }));
  await disconnectedClosed;
  assert.equal(Atomics.load(new Int32Array(worker.current.cancellation), 0), 1, 'Disconnected consumers must cancel their work');
  const invalid = await connect('http://localhost:3001');
  const rejected = new Promise<any>(resolve => invalid.once('message', (raw: any) => resolve(JSON.parse(raw.toString()))));
  invalid.send(JSON.stringify({ type: 'layout', requestId: 'invalid-previous', data: [{ id: 'qa', data: {}, rels: {} }], options, previous: { data: [], tree: {} } }));
  assert.equal((await rejected).message, 'Invalid previous layout');
  await new Promise(resolve => setTimeout(resolve, 650));
  assert.equal(invalid.readyState, WebSocket.CLOSED, 'Rejected requests must release their connection even if the client answers pings');
  console.log('origin, peer quota, idle recovery and upload deadline passed');
  console.log('large layouts survive the former deadline; heartbeats detect disconnected clients');
} finally {
  for (const ws of clients) ws.terminate();
  server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve()));
}

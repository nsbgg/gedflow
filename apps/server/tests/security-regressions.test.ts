import { beforeAll, afterAll, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const directory = mkdtempSync(join(tmpdir(), 'gedflow-security-regression-'));
process.env.DATABASE_URL = `file:${join(directory, 'test.db').replaceAll('\\', '/')}`;
process.env.BETTER_AUTH_SECRET = 'synthetic-sharing-secret-never-production-123456';
process.env.BETTER_AUTH_URL = 'http://localhost:3000'; process.env.CORS_ORIGIN = 'http://localhost:3001'; process.env.NODE_ENV = 'test';
const { db } = await import('@gedflow/db');
const { user } = await import('@gedflow/db/schema/auth');
const { appRouter } = await import('@gedflow/api/routers/index');
const { layoutSnapshot } = await import('@gedflow/db/schema/genealogy');
const client = (db as any).$client;
const caller = (id: string) => appRouter.createCaller({ auth: null, session: { user: { id } }, headers: new Headers() } as any);
const owner = caller('owner'), editor = caller('editor');
const person = (id: string, living?: boolean, birthday?: string) => ({ id, gender: 'U' as const, ...(living === undefined ? {} : { isLiving: living }), names: [{ type: 'birth', value: `${id} PRIVATE NAME`, customLeak: 'private metadata' }], events: birthday ? [{ type: 'BIRT', date: birthday }] : [], notes: ['private note'], residences: [], media: [], rawData: {} });
const data = { format: 'gedflow' as const, version: 3 as const, tree: { title: 'Shared test tree', privateMetadata: 'private layout' },
  people: [person('deceased', false), person('living', true), person('unknown'), person('old', true, '01.01.1800')], relationships: [],
  images: [{ id: 'photo', personId: 'living', src: 'test:private-photo' }], history: { secret: 'embedded historical data' }, layout: { secret: 'embedded private layout' } };
let treeId: string;
beforeAll(async () => {
  const migrations = new URL('../../../packages/db/src/migrations/', import.meta.url);
  for (const file of readdirSync(migrations).filter(name => name.endsWith('.sql')).sort()) await client.executeMultiple(readFileSync(new URL(file, migrations), 'utf8'));
  for (const id of ['owner', 'editor', 'viewer', 'stranger']) await db.insert(user).values({ id, name: id, email: `${id}@example.test`, emailVerified: id !== 'stranger' });
  treeId = (await owner.tree.create({ title: 'Shared test tree', data })).id;
});
afterAll(() => { client.close(); try { rmSync(directory, { recursive: true, force: true }); } catch (error) { if (!['EBUSY', 'EPERM'].includes((error as NodeJS.ErrnoException).code || '')) throw error; } });


test('demo endpoints are absent and anonymous cache writes never persist', async () => {
  expect(Object.keys(appRouter._def.procedures).some(path => path.startsWith('todo.'))).toBe(false);
  const anonymous = appRouter.createCaller({ auth: null, session: null, headers: new Headers() });
  const key = { sessionId: crypto.randomUUID(), treeKey: 'guest:probe', dataSignature: 'x', settingsSignature: 'x', engineVersion: 'x' };
  expect(await anonymous.layoutCache.save({ ...key, layout: { marker: 'anonymous' } })).toEqual({ saved: false });
  expect(await anonymous.layoutCache.load(key)).toBeNull();
  expect((await client.execute('SELECT id FROM layout_snapshot')).rows).toHaveLength(0);
});

test('cache globally removes expired abandoned sessions and bounds account/session churn', async () => {
  const key = { sessionId: crypto.randomUUID(), treeKey: 'guest:expired', dataSignature: 'x', settingsSignature: 'x', engineVersion: 'x' };
  await db.insert(layoutSnapshot).values({ ...key, id: crypto.randomUUID(), userId: null, layout: {}, lastActivityAt: new Date(0), expiresAt: new Date(0) });
  for (let i = 0; i < 22; i++) {
    const tree = await owner.tree.create({ title: 'Cache test ' + i, data });
    expect(await owner.layoutCache.save({ ...key, sessionId: crypto.randomUUID(), treeKey: 'account:' + tree.id, layout: { nodes: [] } })).toEqual({ saved: true });
  }
  expect((await client.execute('SELECT id FROM layout_snapshot WHERE user_id IS NULL')).rows).toHaveLength(0);
  expect((await client.execute('SELECT id FROM layout_snapshot WHERE user_id IS NOT NULL')).rows).toHaveLength(20);
  const ownedKey = { ...key, treeKey: 'account:' + treeId };
  for (let i = 0; i < 3; i++) await owner.layoutCache.save({ ...ownedKey, sessionId: crypto.randomUUID(), layout: { marker: i } });
  const rows = await client.execute({ sql: 'SELECT id FROM layout_snapshot WHERE tree_key=?', args: [ownedKey.treeKey] });
  expect(rows.rows).toHaveLength(1);
  await expect(owner.layoutCache.save({ ...ownedKey, layout: { text: 'x'.repeat(5_000_001) } })).rejects.toThrow('too large');
});

test('an editor cannot import an apparent native owner history event', async () => {
  const invitation = await owner.sharing.invite({ treeId, email: 'editor@example.test', role: 'editor' });
  await editor.sharing.accept({ token: invitation.token });
  const archive = await owner.tree.historyExport({ treeId });
  archive.entries[0]!.actorName = 'owner'; archive.entries[0]!.source = 'web';
  await editor.tree.historyImport({ treeId, archive });
  const entry = (await owner.tree.history({ treeId })).entries[0]!;
  expect(entry.source).toBe('import');
  expect(entry.actorName).toStartWith('editor (archive import');
  expect(entry.actorName).toContain('claimed author: owner');
  const exported = await editor.tree.historyExport({ treeId });
  await editor.tree.historyImport({ treeId, archive: exported });
});

test('activity stays tree scoped and request budgets reset after expiry', async () => {
  const { onCollaborationActivity, signalCollaborationActivity } = await import('@gedflow/api/services/collaboration');
  const { consumeRequestBudget } = await import('@gedflow/api/services/request-limit');
  let first = 0, other = 0;
  const a = onCollaborationActivity('a', () => first++), b = onCollaborationActivity('b', () => other++);
  try { signalCollaborationActivity('a'); expect(first).toBe(1); expect(other).toBe(0); } finally { a(); b(); }
  const key = crypto.randomUUID();
  consumeRequestBudget(key, 2, 100, 1000); consumeRequestBudget(key, 2, 100, 1001);
  expect(() => consumeRequestBudget(key, 2, 100, 1002)).toThrow('Too many requests');
  expect(() => consumeRequestBudget(key, 2, 100, 1100)).not.toThrow();
});

test('sharing mutations enforce their per-user budget even on invalid invitation attempts', async () => {
  const limited = caller('budget-test');
  for (let i = 0; i < 30; i++) await expect(limited.sharing.accept({ token: 'a'.repeat(43) })).rejects.toThrow('invited account');
  await expect(limited.sharing.accept({ token: 'a'.repeat(43) })).rejects.toMatchObject({ code: 'TOO_MANY_REQUESTS' });
});

import { beforeAll, afterAll, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const directory = mkdtempSync(join(tmpdir(), 'gedflow-large-layout-'));
process.env.DATABASE_URL = `file:${join(directory, 'test.db').replaceAll('\\', '/')}`;
process.env.BETTER_AUTH_SECRET = 'synthetic-large-layout-secret-only-tests-123456';
process.env.BETTER_AUTH_URL = 'http://localhost:3000';
process.env.CORS_ORIGIN = 'http://localhost:3001';
process.env.NODE_ENV = 'test';
const { db } = await import('@gedflow/db');
const { user } = await import('@gedflow/db/schema/auth');
const { appRouter } = await import('@gedflow/api/routers/index');
const client = db.$client;
const owner = appRouter.createCaller({ auth: null, session: { user: { id: 'large-layout-owner' } }, headers: new Headers() } as any);
const document = { format: 'gedflow' as const, version: 2 as const, tree: { title: 'Large layout' }, people: [], relationships: [], images: [] };
const keyFor = (id: string, view: string) => ({ sessionId: crypto.randomUUID(), treeKey: `account:${id}`,
  dataSignature: 'large-layout-data', settingsSignature: view, engineVersion: 'engine-1' });

beforeAll(async () => {
  const migrations = new URL('../../../packages/db/src/migrations/', import.meta.url);
  for (const file of readdirSync(migrations).filter(name => name.endsWith('.sql')).sort()) {
    await client.executeMultiple(readFileSync(new URL(file, migrations), 'utf8'));
  }
  await db.insert(user).values({ id: 'large-layout-owner', name: 'Synthetic owner', email: 'large-layout@example.test', emailVerified: true });
});

afterAll(() => { client.close(); try { rmSync(directory, { recursive: true, force: true }); } catch (error) {
  if (!['EBUSY', 'EPERM'].includes((error as NodeJS.ErrnoException).code || '')) throw error;
} });

for (const size of [401, 820]) test(`persists and reloads all ${size} account layout positions`, async () => {
  const { id } = await owner.tree.create({ title: `${size} synthetic positions`, data: document });
  const key = keyFor(id, `view-${size}`);
  const layout = { nodes: Array.from({ length: size }, (_, index) => ({ personId: `person-${index}`, x: index * 13, y: index * 7 })), links: [] };
  expect(await owner.layoutCache.save({ ...key, layout })).toEqual({ saved: true });
  expect(await owner.layoutCache.load({ ...key, sessionId: crypto.randomUUID() })).toEqual(layout);
});

test('parallel account layout saves both finish and retain their independent views', async () => {
  const { id } = await owner.tree.create({ title: 'Concurrent layouts', data: document });
  const nodes = Array.from({ length: 401 }, (_, index) => ({ personId: `parallel-${index}`, x: index, y: -index - 1 }));
  const keys = [keyFor(id, 'parallel-view-a'), keyFor(id, 'parallel-view-b')];
  const results = await Promise.allSettled(keys.map((key, index) => owner.layoutCache.save({ ...key, layout: { nodes, marker: index } })));
  for (const result of results) {
    expect(result.status).toBe('fulfilled');
    if (result.status === 'fulfilled') expect(result.value).toEqual({ saved: true });
  }
  for (let index = 0; index < keys.length; index++) expect(await owner.layoutCache.load(keys[index]!)).toEqual({ nodes, marker: index });
});

test('opening another view while positioning is saved does not fail with a database lock', async () => {
  const { id } = await owner.tree.create({ title: 'Read while saving', data: document });
  const key = keyFor(id, 'read-while-saving');
  const otherKey = keyFor(id, 'already-saved-view');
  const otherLayout = { nodes: [{ personId: 'existing-person', x: 700, y: 120 }], marker: 'accepted-other-view' };
  expect(await owner.layoutCache.save({ ...otherKey, layout: otherLayout })).toEqual({ saved: true });
  const layout = { nodes: Array.from({ length: 401 }, (_, index) => ({ personId: `read-save-${index}`, x: index, y: index })) };
  const results = await Promise.allSettled([
    owner.layoutCache.save({ ...key, layout }),
    owner.layoutCache.load(otherKey),
  ]);
  for (const result of results) expect(result.status).toBe('fulfilled');
  if (results[0]!.status === 'fulfilled') expect(results[0]!.value).toEqual({ saved: true });
  if (results[1]!.status === 'fulfilled') expect(results[1]!.value).toEqual(otherLayout);
  expect(await owner.layoutCache.load(key)).toEqual(layout);
});

test('saving 401 positions concurrently with a tree edit preserves both results', async () => {
  const { id } = await owner.tree.create({ title: 'Before concurrent edit', data: document });
  const key = keyFor(id, 'concurrent-tree-edit');
  const layout = { nodes: Array.from({ length: 401 }, (_, index) => ({ personId: `edit-save-${index}`, x: index * 3, y: index * 5 })) };
  const results = await Promise.allSettled([
    owner.layoutCache.save({ ...key, layout }),
    owner.tree.update({ id, expectedRevision: 0, title: 'After concurrent edit', data: document }),
  ]);
  for (const result of results) expect(result.status).toBe('fulfilled');
  if (results[0]!.status === 'fulfilled') expect(results[0]!.value).toEqual({ saved: true });
  if (results[1]!.status === 'fulfilled') expect(results[1]!.value).toEqual({ updated: true, revision: 1 });
  expect(await owner.tree.get({ id })).toMatchObject({ title: 'After concurrent edit', revision: 1 });
  expect(await owner.layoutCache.load(key)).toEqual(layout);
});

test('a failed positioning transaction rolls back and does not block the next save', async () => {
  const { id } = await owner.tree.create({ title: 'Rollback and retry', data: document });
  const key = keyFor(id, 'rollback-view');
  const accepted = { nodes: [{ personId: 'accepted-person', x: 10, y: 20 }], marker: 'accepted-before-failure' };
  expect(await owner.layoutCache.save({ ...key, layout: accepted })).toEqual({ saved: true });
  await client.executeMultiple("CREATE TRIGGER synthetic_position_failure BEFORE INSERT ON layout_position WHEN NEW.person_id='blocked-person' BEGIN SELECT RAISE(ABORT, 'Synthetic position write failure'); END;");
  try {
    await expect(owner.layoutCache.save({ ...key, layout: { nodes: [{ personId: 'blocked-person', x: 300, y: 400 }], marker: 'must-roll-back' } })).rejects.toThrow();
    expect(await owner.layoutCache.load(key)).toEqual(accepted);
  } finally {
    await client.execute('DROP TRIGGER synthetic_position_failure');
  }
  const retried = { nodes: Array.from({ length: 401 }, (_, index) => ({ personId: `retry-${index}`, x: index, y: -index - 1 })), marker: 'successful-after-failure' };
  expect(await owner.layoutCache.save({ ...key, layout: retried })).toEqual({ saved: true });
  expect(await owner.layoutCache.load(key)).toEqual(retried);
});

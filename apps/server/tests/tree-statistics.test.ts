import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const directory = mkdtempSync(join(tmpdir(), 'gedflow-statistics-'));
process.env.DATABASE_URL = `file:${join(directory, 'test.db').replaceAll('\\', '/')}`;
process.env.BETTER_AUTH_SECRET = 'synthetic-statistics-secret-never-production-123';
process.env.BETTER_AUTH_URL = 'http://localhost:3000';
process.env.CORS_ORIGIN = 'http://localhost:3001';
process.env.NODE_ENV = 'test';
const { db } = await import('@gedflow/db');
const { user } = await import('@gedflow/db/schema/auth');
const { appRouter } = await import('@gedflow/api/routers/index');
const client = db.$client;
const caller = (id: string) => appRouter.createCaller({ auth: null, session: { user: { id } }, headers: new Headers() } as any);
const owner = caller('statistics-owner'), editor = caller('statistics-editor');
const viewer = caller('statistics-viewer'), stranger = caller('statistics-stranger');
const person = (id: string) => ({ id, gender: 'U' as const, names: [{ type: 'birth', value: id }], events: [], notes: [], residences: [], media: [], rawData: {} });
const document = { format: 'gedflow' as const, version: 2 as const, tree: { title: 'Statistics test' },
  people: [person('first')], relationships: [], images: [] };
let treeId = '';

beforeAll(async () => {
  const migrations = new URL('../../../packages/db/src/migrations/', import.meta.url);
  for (const file of readdirSync(migrations).filter(name => name.endsWith('.sql')).sort()) await client.executeMultiple(readFileSync(new URL(file, migrations), 'utf8'));
  for (const id of ['statistics-owner', 'statistics-editor', 'statistics-viewer', 'statistics-stranger']) {
    await db.insert(user).values({ id, name: 'Same display name', email: `${id}@example.test`, emailVerified: true });
  }
  treeId = (await owner.tree.create({ title: 'Statistics test', data: document })).id;
  for (const [role, account] of [['editor', editor], ['viewer', viewer]] as const) {
    const invitation = await owner.sharing.invite({ treeId, role, maxUsers: 1 });
    const request = await account.sharing.accept({ token: invitation.token });
    await owner.sharing.approveRequest({ treeId, requestId: request.requestId! });
  }
  await editor.tree.update({ id: treeId, expectedRevision: 0, operation: 'create_person', data: { ...document, people: [...document.people, person('second')] } });
});

afterAll(() => { client.close(); try { rmSync(directory, { recursive: true, force: true }); } catch (error) { if (!['EBUSY', 'EPERM'].includes((error as NodeJS.ErrnoException).code || '')) throw error; } });

test('attributes first recorded additions to distinct accounts even when names match', async () => {
  const result = await owner.statistics.contributions({ treeId });
  expect(result.contributors.map(entry => ({ userId: entry.userId, peopleAdded: entry.peopleAdded })).sort((a, b) => String(a.userId).localeCompare(String(b.userId))))
    .toEqual([{ userId: 'statistics-editor', peopleAdded: 1 }, { userId: 'statistics-owner', peopleAdded: 1 }]);
  expect((await editor.statistics.contributions({ treeId })).contributors).toEqual(result.contributors);
});

test('does not expose history contributions to viewers, other accounts or anonymous callers', async () => {
  await expect(viewer.statistics.contributions({ treeId })).rejects.toThrow('not found');
  await expect(stranger.statistics.contributions({ treeId })).rejects.toThrow('not found');
  const anonymous = appRouter.createCaller({ auth: null, session: null, headers: new Headers() } as any);
  await expect(anonymous.statistics.contributions({ treeId })).rejects.toThrow();
});

test('imported history does not attribute claimed authors or repeat recorded contributions', async () => {
  const archive = await owner.tree.historyExport({ treeId });
  await owner.tree.historyImport({ treeId, archive });
  const result = await owner.statistics.contributions({ treeId });
  expect(result.contributors.reduce((sum, entry) => sum + entry.peopleAdded, 0)).toBe(2);
  expect(result.excludedImportedRevisions).toBe(archive.entries.length);
});

test('restoring an earlier person does not count them as a newly created contribution', async () => {
  const current = (await owner.tree.get({ id: treeId }))!;
  await owner.tree.update({ id: treeId, expectedRevision: current.revision, operation: 'delete_person', data: document });
  const preview = await owner.tree.historyPreview({ treeId, revision: 1, mode: 'restore' });
  await owner.tree.historyApply({ treeId, revision: 1, mode: 'restore', expectedRevision: preview.currentRevision, requestId: crypto.randomUUID() });
  const result = await owner.statistics.contributions({ treeId });
  expect(result.contributors.reduce((sum, entry) => sum + entry.peopleAdded, 0)).toBe(2);
});

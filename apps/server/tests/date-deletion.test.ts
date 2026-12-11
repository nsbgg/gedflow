import { beforeAll, afterAll, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const directory = mkdtempSync(join(tmpdir(), 'gedflow-date-deletion-'));
process.env.DATABASE_URL = `file:${join(directory, 'test.db').replaceAll('\\', '/')}`;
process.env.BETTER_AUTH_SECRET = 'synthetic-date-deletion-secret-at-least-32';
process.env.BETTER_AUTH_URL = 'http://localhost:3000';
process.env.CORS_ORIGIN = 'http://localhost:3001';
process.env.NODE_ENV = 'test';
for (const name of Object.keys(process.env)) if (name.startsWith('GEDFLOW_SMTP_') || name.startsWith('GEDFLOW_EMAIL_')) delete process.env[name];
const { db } = await import('@gedflow/db');
const { user } = await import('@gedflow/db/schema/auth');
const { appRouter } = await import('@gedflow/api/routers/index');
const { deleteAccountData } = await import('@gedflow/api/services/account-data');
const client = db.$client;
const caller = (id: string) => appRouter.createCaller({ auth: null, session: { user: { id } }, headers: new Headers() } as never);
const owner = caller('date-owner');
const other = caller('date-other');
const document = {
  format: 'gedflow' as const, version: 3 as const, tree: { title: 'Synthetic dated tree' },
  people: ['a', 'b'].map(id => ({ id, gender: 'U' as const, names: [{ type: 'birth', value: `Date test ${id}` }], events: [], notes: [], residences: [], media: [], rawData: {} })),
  relationships: [{ id: 'marriage', type: 'partner' as const, personIds: ['a', 'b'], childIds: [], startDate: '1903', endDate: '1950', events: [], source: 'user' as const }], images: [],
};
const hasDate = async (id: string) => (await client.execute({ sql: 'SELECT id FROM genealogy_date WHERE id=?', args: [id] })).rows.length > 0;

beforeAll(async () => {
  const migrations = new URL('../../../packages/db/src/migrations/', import.meta.url);
  for (const file of readdirSync(migrations).filter(name => name.endsWith('.sql')).sort()) await client.executeMultiple(readFileSync(new URL(file, migrations), 'utf8'));
  for (const id of ['date-owner', 'date-other', 'date-deleted-owner']) await db.insert(user).values({ id, name: id, email: `${id}@example.test` });
});

afterAll(() => { client.close(); try { rmSync(directory, { recursive: true, force: true }); } catch (error) { if (!['EBUSY', 'EPERM'].includes((error as NodeJS.ErrnoException).code || '')) throw error; } });

test('removing a relationship cleans its dates while the reversible history remains intact', async () => {
  const tree = await owner.tree.create({ title: document.tree.title, data: document });
  const start = `${tree.id}:relationship:marriage:start`, end = `${tree.id}:relationship:marriage:end`;
  expect(await hasDate(start)).toBe(true);
  expect(await hasDate(end)).toBe(true);
  await owner.tree.update({ id: tree.id, expectedRevision: 0, data: { ...document, relationships: [] } });
  expect(await hasDate(start)).toBe(false);
  expect(await hasDate(end)).toBe(false);
  expect(JSON.stringify(await owner.tree.historyExport({ treeId: tree.id }))).toContain('1903');
});

test('tree deletion removes its dates and captured legacy references without deleting another tree\'s referenced date', async () => {
  const tree = await owner.tree.create({ title: document.tree.title, data: document });
  const foreign = await other.tree.create({ title: 'Unrelated tree', data: { ...document, relationships: [] } });
  const shared = `${tree.id}:relationship:marriage:start`;
  const end = `${tree.id}:relationship:marriage:end`;
  await client.execute({ sql: 'INSERT INTO genealogy_person_event (id,person_id,type,date_id) VALUES (?,?,?,?)', args: ['foreign-date-reference', `${foreign.id}:person:a`, 'DATA', shared] });
  await client.execute({ sql: 'INSERT INTO genealogy_date (id,original) VALUES (?,?)', args: ['legacy-unprefixed-date', '1888'] });
  await client.execute({ sql: 'INSERT INTO genealogy_person_event (id,person_id,type,date_id) VALUES (?,?,?,?)', args: ['legacy-date-reference', `${tree.id}:person:a`, 'DATA', 'legacy-unprefixed-date'] });
  expect(await other.tree.delete({ id: tree.id })).toEqual({ deleted: false });
  expect(await hasDate(end)).toBe(true);
  expect(await owner.tree.delete({ id: tree.id })).toEqual({ deleted: true });
  expect(await owner.tree.get({ id: tree.id })).toBeNull();
  expect(await hasDate(end)).toBe(false);
  expect(await hasDate('legacy-unprefixed-date')).toBe(false);
  expect(await hasDate(shared)).toBe(true);
  expect(await other.tree.get({ id: foreign.id })).not.toBeNull();
  expect(await other.tree.delete({ id: foreign.id })).toEqual({ deleted: true });
  expect(await hasDate(shared)).toBe(false);
});

test('date cleanup failure rolls the entire tree deletion back', async () => {
  const tree = await owner.tree.create({ title: document.tree.title, data: document });
  const start = `${tree.id}:relationship:marriage:start`;
  await client.execute({ sql: `CREATE TRIGGER reject_date_cleanup BEFORE DELETE ON genealogy_date WHEN OLD.id='${start}' BEGIN SELECT RAISE(ABORT,'synthetic cleanup failure'); END` });
  try {
    await expect(owner.tree.delete({ id: tree.id })).rejects.toThrow();
    expect(await owner.tree.get({ id: tree.id })).not.toBeNull();
    expect(await hasDate(start)).toBe(true);
    expect((await client.execute({ sql: 'SELECT id FROM genealogy_relationship WHERE tree_id=?', args: [tree.id] })).rows).toHaveLength(1);
  } finally { await client.execute('DROP TRIGGER reject_date_cleanup'); }
  expect(await owner.tree.delete({ id: tree.id })).toEqual({ deleted: true });
  expect(await hasDate(start)).toBe(false);
});

test('tree deletion followed by account deletion leaves no normalized dates for that owner', async () => {
  const deleting = caller('date-deleted-owner');
  const tree = await deleting.tree.create({ title: document.tree.title, data: document });
  const start = `${tree.id}:relationship:marriage:start`;
  expect(await deleting.tree.delete({ id: tree.id })).toEqual({ deleted: true });
  expect(await hasDate(start)).toBe(false);
  expect(await deleteAccountData('date-deleted-owner')).toEqual({ deleted: true });
  expect(await hasDate(start)).toBe(false);
});

test('updating dates preserves the current relationship date and removes a cleared end date', async () => {
  const tree = await owner.tree.create({ title: document.tree.title, data: document });
  const start = `${tree.id}:relationship:marriage:start`, end = `${tree.id}:relationship:marriage:end`;
  await owner.tree.update({ id: tree.id, expectedRevision: 0, data: { ...document,
    relationships: [{ ...document.relationships[0]!, startDate: '1904', endDate: undefined }],
  } });
  expect((await client.execute({ sql: 'SELECT original FROM genealogy_date WHERE id=?', args: [start] })).rows[0]!.original).toBe('1904');
  expect(await hasDate(end)).toBe(false);
  const saved = await owner.tree.get({ id: tree.id });
  expect((saved?.data as typeof document).relationships[0]!.startDate).toBe('1904');
});

test('tree deletion cleans large legacy orphan sets without reaching the SQLite variable limit', async () => {
  const tree = await owner.tree.create({ title: document.tree.title, data: document });
  const values = Array.from({ length: 820 }, (_, index) => ({ sql: 'INSERT INTO genealogy_date (id,original) VALUES (?,?)', args: [`${tree.id}:old-date:${index}`, '1900'] }));
  await client.batch(values, 'write');
  expect(await owner.tree.delete({ id: tree.id })).toEqual({ deleted: true });
  expect((await client.execute({ sql: 'SELECT id FROM genealogy_date WHERE substr(id,1,?)=?', args: [tree.id.length + 1, `${tree.id}:`] })).rows).toHaveLength(0);
});

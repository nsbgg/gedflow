import { beforeAll, afterAll, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ResearchData } from '@gedflow/api/domain/research';
const directory = mkdtempSync(join(tmpdir(), 'gedflow-research-'));
process.env.DATABASE_URL = `file:${join(directory, 'test.db').replaceAll('\\', '/')}`;
process.env.BETTER_AUTH_SECRET = 'synthetic-research-secret-never-production-123456';
process.env.BETTER_AUTH_URL = 'http://localhost:3000'; process.env.CORS_ORIGIN = 'http://localhost:3001'; process.env.NODE_ENV = 'test';
const { db } = await import('@gedflow/db');
const { user } = await import('@gedflow/db/schema/auth');
const { treeMember } = await import('@gedflow/db/schema/genealogy');
const { appRouter } = await import('@gedflow/api/routers/index');
const { createGedflowJson } = await import('../../web/src/utils/gedflow-json');
const { readResearchData } = await import('@gedflow/api/domain/research');
const client = db.$client;
const caller = (id: string) => appRouter.createCaller({ auth: null, session: { user: { id } }, headers: new Headers() } as any);
const owner = caller('owner'), editor = caller('editor'), viewer = caller('viewer'), stranger = caller('stranger');
const people = [{ id: 'alice', data: { gender: 'F' as const, label: 'Alice', living: false }, rels: { parents: [], spouses: [], children: [] } }];
const research: ResearchData = { notes: [{ id: 'root', title: 'Family origins', text: 'Private family history', personIds: ['alice'], sources: [{ title: 'Parish book', citation: 'Page 17', url: 'https://example.test/source' }] },
  { id: 'child', title: 'Follow up', text: 'Private question', parentId: 'root', personIds: [], sources: [] }],
  media: [{ id: 'home', title: 'Family home', src: 'data:image/png;base64,AAAA', date: '1920', personIds: ['alice'], place: { name: 'Berlin', lat: 52.52, lon: 13.405 } }] };
let treeId: string;
beforeAll(async () => {
  const migrations = new URL('../../../packages/db/src/migrations/', import.meta.url);
  for (const file of readdirSync(migrations).filter(name => name.endsWith('.sql')).sort()) await client.executeMultiple(readFileSync(new URL(file, migrations), 'utf8'));
  for (const id of ['owner', 'editor', 'viewer', 'stranger']) await db.insert(user).values({ id, name: id, email: `${id}@example.test` });
  treeId = (await owner.tree.create({ title: 'Family', data: createGedflowJson(people, { research }) })).id;
  await db.insert(treeMember).values([{ treeId, userId: 'editor', role: 'editor' }, { treeId, userId: 'viewer', role: 'viewer' }]);
});
afterAll(() => { client.close(); try { rmSync(directory, { recursive: true, force: true }); } catch (error) { if (!['EBUSY', 'EPERM'].includes((error as NodeJS.ErrnoException).code || '')) throw error; } });

test('5000 imported account revisions can be fully exported and imported again with destination baselines', async () => {
  const document = createGedflowJson([], { title: 'Large history' });
  const source = await owner.tree.create({ title: 'Large history', data: document });
  const archive = { version: 1, entries: Array.from({ length: 5000 }, (_, revision) => ({
    revision, actorName: 'Original owner', source: 'web', operation: 'update_tree', targetRevision: null,
    createdAt: '2026-01-01T00:00:00.000Z', before: null, after: { title: 'Large history', document },
  })) };
  await owner.tree.historyImport({ treeId: source.id, archive });
  const exported = await owner.tree.historyExport({ treeId: source.id, compact: true });
  const { expandHistoryArchive } = await import('@gedflow/api/domain/history-archive');
  const restored = expandHistoryArchive(exported);
  expect(restored.entries).toHaveLength(5001);
  expect(restored.entries.at(-1)!.after.document).toEqual(document);
  const target = await owner.tree.create({ title: 'Target', data: document });
  await owner.tree.historyImport({ treeId: target.id, archive: JSON.parse(JSON.stringify(exported)) });
  const reexported = expandHistoryArchive(await owner.tree.historyExport({ treeId: target.id, compact: true }));
  expect(reexported.entries).toHaveLength(5002);
  expect(reexported.entries.at(-1)!.after.document).toEqual(document);
  expect(reexported.entries.at(-1)!.revision).toBe(5001);
}, 30000);

test('a later history batch failure rolls back every imported revision and the tree revision', async () => {
  const document = createGedflowJson([], { title: 'Atomic history' });
  const tree = await owner.tree.create({ title: 'Atomic history', data: document });
  const archive = { version: 1, entries: Array.from({ length: 200 }, (_, revision) => ({
    revision, actorName: 'Original owner', source: 'web', operation: revision === 149 ? 'reject_late_import' : 'update_tree', targetRevision: null,
    createdAt: '2026-01-01T00:00:00.000Z', before: null, after: { title: 'Atomic history', document },
  })) };
  await client.execute("CREATE TRIGGER reject_late_archive BEFORE INSERT ON genealogy_tree_history WHEN NEW.operation='reject_late_import' BEGIN SELECT RAISE(ABORT, 'late import failure'); END");
  try {
    await expect(owner.tree.historyImport({ treeId: tree.id, archive })).rejects.toThrow();
    expect((await owner.tree.get({ id: tree.id }))!.revision).toBe(0);
    expect((await owner.tree.historyExport({ treeId: tree.id })).entries).toHaveLength(1);
  } finally { await client.execute('DROP TRIGGER reject_late_archive'); }
});

test('compact history export deduplicates large media and can be imported without losing revisions or permissions', async () => {
  const image = `data:image/png;base64,${'A'.repeat(1024 * 1024)}`;
  const withMedia = { ...research, media: [{ ...research.media[0]!, src: image }] };
  const source = await owner.tree.create({ title: 'Compact source', data: createGedflowJson(people, { research: withMedia }) });
  await owner.tree.update({ id: source.id, expectedRevision: 0, data: createGedflowJson(people, { research: withMedia }) });
  const archive = await owner.tree.historyExport({ treeId: source.id, compact: true } as any);
  expect(archive.version).toBe(2);
  expect(archive.entries).toHaveLength(2);
  expect(JSON.stringify(archive).length).toBeLessThan(2 * 1024 * 1024);
  await expect(stranger.tree.historyExport({ treeId: source.id, compact: true } as any)).rejects.toThrow();
  const target = await owner.tree.create({ title: 'Compact target', data: createGedflowJson(people) });
  await expect(stranger.tree.historyImport({ treeId: target.id, archive })).rejects.toThrow();
  const invalid = { ...archive, entries: archive.entries.map(entry => ({ ...entry, after: { title: 'Family', document: [4, -1] } })) };
  await expect(owner.tree.historyImport({ treeId: target.id, archive: invalid })).rejects.toThrow();
  expect((await owner.tree.get({ id: target.id }))!.revision).toBe(0);
  await owner.tree.historyImport({ treeId: target.id, archive });
  const restored = await owner.tree.historyExport({ treeId: target.id });
  expect(restored.version).toBe(1);
  expect(restored.entries).toHaveLength(3);
  expect(JSON.stringify(restored)).toContain(image);
});

test('research roundtrips through account reads and normalized note and media records', async () => {
  expect(readResearchData((await owner.tree.get({ id: treeId }))!.data)).toEqual(research);
  const notes = await client.execute({ sql: 'SELECT title, text, parent_id, person_ids, sources FROM genealogy_research_note WHERE tree_id=? ORDER BY title', args: [treeId] });
  expect(notes.rows).toHaveLength(2);
  expect(notes.rows[0]!.text).toBe('Private family history');
  expect(JSON.parse(String(notes.rows[0]!.sources))[0].citation).toBe('Page 17');
  expect(notes.rows[1]!.parent_id).toBe('root');
  const media = await client.execute({ sql: 'SELECT title, latitude, longitude, date FROM genealogy_research_media WHERE tree_id=?', args: [treeId] });
  expect(media.rows).toMatchObject([{ title: 'Family home', latitude: 52.52, longitude: 13.405, date: '1920' }]);
});

test('viewers receive no research, strangers cannot read it or write it, editors retain access', async () => {
  const visible = await viewer.tree.get({ id: treeId });
  expect(readResearchData(visible!.data)).toEqual({ notes: [], media: [] });
  expect(JSON.stringify(visible)).not.toContain('Private family');
  expect(await stranger.tree.get({ id: treeId })).toBeNull();
  expect(readResearchData((await editor.tree.get({ id: treeId }))!.data)).toEqual(research);
  await expect(viewer.tree.update({ id: treeId, expectedRevision: 0, data: createGedflowJson(people, { research }) })).rejects.toThrow('not found');
  await expect(stranger.tree.update({ id: treeId, expectedRevision: 0, data: createGedflowJson(people, { research }) })).rejects.toThrow('not found');
});

test('server rejects cross-tree person links and unsafe research input before writing', async () => {
  const badReferences = createGedflowJson(people, { research });
  badReferences.tree.research!.notes[0]!.personIds = ['other-tree-person'];
  await expect(owner.tree.update({ id: treeId, expectedRevision: 0, data: badReferences })).rejects.toThrow('Research links');
  const unsafe = createGedflowJson(people, { research });
  unsafe.tree.research!.media[0]!.src = 'javascript:alert(1)';
  await expect(owner.tree.update({ id: treeId, expectedRevision: 0, data: unsafe })).rejects.toThrow();
  expect((await owner.tree.get({ id: treeId }))!.revision).toBe(0);
});

test('editor changes enter account history and remove normalized research on clearing the collection', async () => {
  await editor.tree.update({ id: treeId, expectedRevision: 0, data: createGedflowJson(people, { research: { notes: [], media: [] } }) });
  expect(readResearchData((await owner.tree.get({ id: treeId }))!.data)).toEqual({ notes: [], media: [] });
  const archive = await owner.tree.historyExport({ treeId });
  expect(readResearchData(archive.entries.at(-1)!.before!.document)).toEqual(research);
  expect(readResearchData(archive.entries.at(-1)!.after!.document)).toEqual({ notes: [], media: [] });
  expect((await client.execute({ sql: 'SELECT id FROM genealogy_research_note WHERE tree_id=?', args: [treeId] })).rows).toHaveLength(0);
  expect((await client.execute({ sql: 'SELECT id FROM genealogy_research_media WHERE tree_id=?', args: [treeId] })).rows).toHaveLength(0);
});

test('arbitrary attachment bytes and original names survive account edits and history', async () => {
  const attachments = { notes: [], media: [{ id: 'archive', title: 'Family archive', src: 'data:application/octet-stream;base64,UEsDBA==', fileName: 'Family.zip', personIds: ['alice'] }] };
  const tree = await owner.tree.create({ title: 'Attachments', data: createGedflowJson(people, { research: attachments }) });
  expect(readResearchData((await owner.tree.get({ id: tree.id }))!.data)).toEqual(attachments);
  const renamed = { ...attachments, media: [{ ...attachments.media[0]!, title: 'Renamed archive' }] };
  await owner.tree.update({ id: tree.id, expectedRevision: 0, data: createGedflowJson(people, { research: renamed }) });
  expect(readResearchData((await owner.tree.get({ id: tree.id }))!.data)).toEqual(renamed);
  const archive = await owner.tree.historyExport({ treeId: tree.id });
  expect(readResearchData(archive.entries.at(-1)!.before!.document)).toEqual(attachments);
  expect(readResearchData(archive.entries.at(-1)!.after!.document)).toEqual(renamed);
  expect(await stranger.tree.get({ id: tree.id })).toBeNull();
});

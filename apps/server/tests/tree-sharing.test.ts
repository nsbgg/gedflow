import { beforeAll, afterAll, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CanonicalDocument } from '@gedflow/api/services/tree-document';
const directory = mkdtempSync(join(tmpdir(), 'gedflow-sharing-'));
process.env.DATABASE_URL = `file:${join(directory, 'test.db').replaceAll('\\', '/')}`;
process.env.BETTER_AUTH_SECRET = 'synthetic-sharing-secret-never-production-123456';
process.env.BETTER_AUTH_URL = 'http://localhost:3000'; process.env.CORS_ORIGIN = 'http://localhost:3001'; process.env.NODE_ENV = 'test';
const { db } = await import('@gedflow/db');
const { user } = await import('@gedflow/db/schema/auth');
const { appRouter } = await import('@gedflow/api/routers/index');
const { layoutSnapshot } = await import('@gedflow/db/schema/genealogy');
const { exportAccountData } = await import('@gedflow/api/services/account-data');
const { connectCollaborator, disconnectCollaborator, collaborationPresence, selectCollaborativePerson, collaborativeWrite } = await import('@gedflow/api/services/collaboration');
const { parseGedflowJson } = await import('../../web/src/utils/gedflow-json');
const { viewerDocument } = await import('@gedflow/api/services/tree-access');
const { canonicalDocument } = await import('@gedflow/api/services/tree-document');
const client = db.$client;
const caller = (id: string) => appRouter.createCaller({ auth: null, session: { user: { id } }, headers: new Headers() } as any);
const owner = caller('owner'), editor = caller('editor'), viewer = caller('viewer'), stranger = caller('stranger');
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

test('invitation links are owner-only, hashed, expiring and require explicit owner approval', async () => {
  expect(await stranger.tree.get({ id: treeId })).toBeNull();
  await expect(stranger.sharing.invite({ treeId, role: 'editor', maxUsers: 1 })).rejects.toThrow('not found');
  const invite = await owner.sharing.invite({ treeId, role: 'viewer', maxUsers: 1 });
  const stored = await client.execute({ sql: 'SELECT token_hash FROM genealogy_tree_invitation WHERE id=?', args: [invite.id] });
  expect(stored.rows).toHaveLength(1);
  expect(stored.rows[0]!.token_hash).not.toBe(invite.token);
  expect(JSON.stringify(await owner.sharing.list({ treeId }))).not.toContain(invite.token);
  const forwarded = await editor.sharing.accept({ token: invite.token });
  expect(forwarded.status).toBe('pending');
  expect(await editor.tree.get({ id: treeId })).toBeNull();
  const request = await viewer.sharing.accept({ token: invite.token });
  expect(request.status).toBe('pending');
  await owner.sharing.approveRequest({ treeId, requestId: request.requestId! });
  expect(await viewer.sharing.accept({ token: invite.token })).toEqual({ status: 'approved', treeId, role: 'viewer' });
  const unverified = await owner.sharing.invite({ treeId, role: 'viewer', maxUsers: 1 });
  await expect(stranger.sharing.accept({ token: unverified.token })).rejects.toThrow();
  await owner.sharing.revokeInvitation({ treeId, id: unverified.id });
  await expect(stranger.sharing.accept({ token: unverified.token })).rejects.toThrow();
  const expired = await owner.sharing.invite({ treeId, role: 'editor', maxUsers: 1 });
  await client.execute({ sql: 'UPDATE genealogy_tree_invitation SET expires_at=? WHERE id=?', args: [Date.now() - 1, expired.id] });
  await expect(editor.sharing.accept({ token: expired.token })).rejects.toThrow();
});

test('viewer delivery removes private records, embedded snapshots and historical data', async () => {
  const result = await viewer.tree.get({ id: treeId });
  expect(result!.role).toBe('viewer');
  const doc = result!.data as any;
  expect(doc.people.map((item: any) => item.id)).toEqual(['deceased', 'old']);
  expect(parseGedflowJson(doc)).toHaveLength(2);
  for (const privateText of ['living PRIVATE NAME', 'unknown PRIVATE NAME', 'private note', 'customLeak', 'private-photo', 'embedded historical', 'private layout']) expect(JSON.stringify(doc)).not.toContain(privateText);
  expect((await viewer.tree.list()).some(tree => tree.id === treeId)).toBe(true);
  await expect(viewer.tree.update({ id: treeId, expectedRevision: 0, data })).rejects.toThrow('not found');
  await expect(viewer.tree.historyExport({ treeId })).rejects.toThrow('not found');
  await expect(viewer.tree.historyDetail({ treeId, revision: 0 })).rejects.toThrow('not found');
  await expect(viewer.sharing.list({ treeId })).rejects.toThrow();
  expect(await viewer.tree.delete({ id: treeId })).toEqual({ deleted: false });
});

test('viewer delivery honors explicit life states over age, death data and stale raw flags', () => {
  const document = { ...data, relationships: [], people: [
    { ...person('manual-unknown', false, '01 JAN 1800'), lifeStatus: 'unknown', rawData: { lifeStatus: 'deceased', living: false }, events: [{ type: 'BIRT', date: '01 JAN 1800' }, { type: 'DEAT', date: '01 JAN 1880' }] },
    { ...person('manual-living', false, '01 JAN 1800'), lifeStatus: 'living' },
    { ...person('manual-deceased', true, '01 JAN 2000'), lifeStatus: 'deceased' },
    person('automatic-living', undefined, '01 JAN 2000'),
  ] };
  const visible = viewerDocument(document);
  expect(visible.people.map(person => person.id)).toEqual(['manual-deceased']);
  expect(JSON.stringify(visible)).not.toContain('manual-unknown PRIVATE NAME');
  expect(parseGedflowJson(visible)[0]!.data.living).toBe(false);
  expect(canonicalDocument.safeParse({ ...document, people: [{ ...document.people[0], lifeStatus: 'invalid' }] }).success).toBe(false);
});

test('account tree saves retain canonical life selections and reject invalid states', async () => {
  const document = { ...data, version: 2 as const, images: [], relationships: [], people: [
    { ...person('chosen-living', false), lifeStatus: 'living' },
    { ...person('chosen-unknown', true), lifeStatus: 'unknown' },
    { ...person('chosen-deceased', true), lifeStatus: 'deceased' },
  ] } satisfies CanonicalDocument;
  const created = await owner.tree.create({ title: 'Life status storage', data: document });
  const stored = await owner.tree.get({ id: created.id });
  const restored = parseGedflowJson(stored!.data);
  expect(restored.map(person => person.data.lifeStatus)).toEqual(['living', 'unknown', 'deceased']);
  expect(restored.map(person => person.data.living)).toEqual([true, undefined, false]);
  // Normalized rows are a second storage representation consumed by downstream
  // genealogy queries; top-level selections must override stale/missing raw flags.
  const rows = (await client.execute({ sql: 'SELECT id, is_living, custom_data FROM genealogy_person WHERE tree_id=?', args: [created.id] })).rows;
  for (const [id, lifeStatus, isLiving] of [['chosen-living', 'living', true], ['chosen-unknown', 'unknown', null], ['chosen-deceased', 'deceased', false]] as const) {
    const row = rows.find(row => row.id === `${created.id}:person:${id}`)!;
    expect(row.is_living).toBe(isLiving === null ? null : isLiving ? 1 : 0);
    const customData = JSON.parse(String(row.custom_data));
    expect(customData).toMatchObject({ lifeStatus });
    if (lifeStatus === 'unknown') expect(customData).not.toHaveProperty('living');
  }
  await expect(owner.tree.update({ id: created.id, expectedRevision: stored!.revision,
    // Deliberately send an invalid external payload to exercise server validation.
    data: { ...document, people: [{ ...document.people[0], lifeStatus: 'invalid' }] } as unknown as CanonicalDocument })).rejects.toThrow();
  await owner.tree.updatePerson({ treeId: created.id, personId: 'chosen-unknown', isLiving: false,
    expectedRevision: stored!.revision, requestId: crypto.randomUUID() });
  const changed = await owner.tree.get({ id: created.id });
  expect(parseGedflowJson(changed!.data).find(person => person.id === 'chosen-unknown')!.data.lifeStatus).toBe('deceased');
  await owner.tree.updatePerson({ treeId: created.id, personId: 'chosen-unknown', isLiving: true,
    expectedRevision: changed!.revision, requestId: crypto.randomUUID() });
  const madeLiving = await owner.tree.get({ id: created.id });
  expect(parseGedflowJson(madeLiving!.data).find(person => person.id === 'chosen-unknown')!.data.lifeStatus).toBe('living');
  const fresh = await owner.tree.createPerson({ treeId: created.id, expectedRevision: madeLiving!.revision,
    requestId: crypto.randomUUID(), name: 'Explicit creation', isLiving: false });
  expect(fresh.person).toMatchObject({ lifeStatus: 'deceased', isLiving: false, rawData: { lifeStatus: 'deceased', living: false } });
  expect(await owner.tree.delete({ id: created.id })).toEqual({ deleted: true });
});

test('editors collaborate with revision conflicts and attribution; downgrades and revocation apply immediately', async () => {
  const invite = await owner.sharing.invite({ treeId, role: 'editor', maxUsers: 1 });
  const request = await editor.sharing.accept({ token: invite.token });
  await owner.sharing.approveRequest({ treeId, requestId: request.requestId! });
  expect(((await editor.tree.get({ id: treeId }))!.data as any).people).toHaveLength(4);
  expect(await editor.tree.update({ id: treeId, expectedRevision: 0, data, title: 'Edited collaboratively' })).toEqual({ updated: true, revision: 1 });
  await expect(owner.tree.update({ id: treeId, expectedRevision: 0, data })).rejects.toThrow('changed');
  expect((await owner.tree.historyDetail({ treeId, revision: 1 })).actorName).toBe('editor');
  expect((await editor.tree.historyExport({ treeId })).entries).toHaveLength(2);
  await expect(editor.sharing.changeRole({ treeId, userId: 'viewer', role: 'editor' })).rejects.toThrow();
  await expect(owner.sharing.changeRole({ treeId, userId: 'owner', role: 'viewer' })).rejects.toThrow('owner role');
  const staleEditorInvite = await owner.sharing.invite({ treeId, role: 'editor', maxUsers: 1 });
  await owner.sharing.changeRole({ treeId, userId: 'editor', role: 'viewer' });
  expect(await editor.sharing.accept({ token: staleEditorInvite.token })).toMatchObject({ status: 'approved', role: 'viewer' });
  expect(((await editor.tree.get({ id: treeId }))!.data as any).people).toHaveLength(2);
  await expect(editor.tree.update({ id: treeId, expectedRevision: 1, data })).rejects.toThrow();
  const staleViewerInvite = await owner.sharing.invite({ treeId, role: 'editor', maxUsers: 1 });
  await owner.sharing.removeMember({ treeId, userId: 'viewer' });
  expect((await viewer.sharing.accept({ token: staleViewerInvite.token })).status).toBe('pending');
  expect(await viewer.tree.get({ id: treeId })).toBeNull();
  expect((await viewer.tree.list()).some(tree => tree.id === treeId)).toBe(false);
});

test('stored shared layouts cannot bypass viewer permissions or account exports', async () => {
  const key = { sessionId: crypto.randomUUID(), treeKey: `account:${treeId}`, dataSignature: 'test', settingsSignature: 'test', engineVersion: 'test' };
  await db.insert(layoutSnapshot).values({ ...key, id: crypto.randomUUID(), treeId, userId: 'editor',
    layout: { privateName: 'Living private layout' }, lastActivityAt: new Date(), expiresAt: null });
  expect(await editor.layoutCache.load(key)).toBeNull();
  expect(await editor.layoutCache.save({ ...key, layout: {} })).toEqual({ saved: false });
  const archive = await exportAccountData('editor');
  expect(archive.layouts).toEqual([]);
  expect(JSON.stringify(archive)).not.toContain('Living private layout');
  const retained = await client.execute({ sql: 'SELECT id FROM layout_snapshot WHERE user_id=?', args: ['editor'] });
  expect(retained.rows).toHaveLength(1);
});

test('person locks enforce API, relationship, image and history writes and release safely', async () => {
  await owner.sharing.changeRole({ treeId, userId: 'editor', role: 'editor' });
  const connectionId = crypto.randomUUID();
  const secondId = crypto.randomUUID();
  connectCollaborator(connectionId, { treeId, userId: 'owner', name: 'Owner', image: null });
  connectCollaborator(secondId, { treeId, userId: 'editor', name: 'Editor', image: null });
  try {
    await owner.collaboration.select({ treeId, connectionId, personId: 'deceased' });
    await expect(editor.collaboration.select({ treeId, connectionId, personId: null })).rejects.toThrow('Reconnect');
    await expect(editor.collaboration.select({ treeId, connectionId: secondId, personId: 'deceased' })).rejects.toThrow('being edited');
    const current = (await editor.tree.get({ id: treeId }))!;
    const changed = structuredClone(current.data) as any;
    changed.people[0].notes = ['parallel edit'];
    await expect(editor.tree.update({ id: treeId, expectedRevision: current.revision, data: changed })).rejects.toThrow('being edited');
    await expect(editor.tree.updatePerson({ treeId, expectedRevision: current.revision, requestId: crypto.randomUUID(), personId: 'deceased', name: 'Parallel name' })).rejects.toThrow('being edited');
    const image = structuredClone(current.data) as any;
    image.images.push({ id: 'locked-photo', personId: 'deceased', src: 'test:photo' });
    await expect(editor.tree.update({ id: treeId, expectedRevision: current.revision, data: image })).rejects.toThrow('being edited');
    await expect(editor.tree.createRelationship({ treeId, expectedRevision: current.revision, requestId: crypto.randomUUID(), type: 'partner', personIds: ['deceased', 'living'], childIds: [] })).rejects.toThrow('being edited');
    expect(collaborationPresence(treeId)[0]?.userId).toBe('owner');
    const independent = await editor.tree.updatePerson({ treeId, expectedRevision: current.revision, requestId: crypto.randomUUID(), personId: 'living', name: 'Independent edit' });
    const ownEdit = await owner.tree.updatePerson({ treeId, expectedRevision: independent.revision, requestId: crypto.randomUUID(), personId: 'deceased', name: 'Owner edit' });
    await expect(editor.tree.historyApply({ treeId, revision: 0, mode: 'restore', expectedRevision: ownEdit.revision, requestId: crypto.randomUUID() })).rejects.toThrow('being edited');
    let finish!: () => void;
    const pending = collaborativeWrite(treeId, 'owner', () => new Promise<void>(resolve => { finish = resolve; }));
    try { expect(() => selectCollaborativePerson(secondId, treeId, 'editor', 'living')).toThrow('synchronized'); }
    finally { finish(); await pending; }
    selectCollaborativePerson(secondId, treeId, 'editor', 'living');
    disconnectCollaborator(connectionId);
    await editor.collaboration.select({ treeId, connectionId: secondId, personId: 'deceased' });
    expect(collaborationPresence(treeId).find(item => item.personId === 'deceased')?.userId).toBe('editor');
    const now = Date.now;
    try { Date.now = () => now() + 31_000; expect(collaborationPresence(treeId)).toEqual([]); } finally { Date.now = now; }
    expect(() => selectCollaborativePerson(secondId, treeId, 'editor', 'deceased')).toThrow('Reconnect');
  } finally { disconnectCollaborator(connectionId); disconnectCollaborator(secondId); }
});

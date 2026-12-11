import { beforeAll, afterAll, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const directory = mkdtempSync(join(tmpdir(), 'gedflow-durable-layout-'));
process.env.DATABASE_URL = `file:${join(directory, 'test.db').replaceAll('\\', '/')}`;
process.env.BETTER_AUTH_SECRET = 'synthetic-layout-persistence-secret-only-tests-123456';
process.env.BETTER_AUTH_URL = 'http://localhost:3000';
process.env.CORS_ORIGIN = 'http://localhost:3001';
process.env.NODE_ENV = 'test';
const { db } = await import('@gedflow/db');
const { user } = await import('@gedflow/db/schema/auth');
const { genealogyTree, layoutSnapshot } = await import('@gedflow/db/schema/genealogy');
const { appRouter } = await import('@gedflow/api/routers/index');
const { pruneExpiredLayoutSnapshots } = await import('@gedflow/api/routers/layout-cache');
const { exportAccountData, deleteAccountData } = await import('@gedflow/api/services/account-data');
const client = db.$client;
const caller = (id?: string) => appRouter.createCaller({ auth: null, session: id ? { user: { id } } : null, headers: new Headers() } as any);
const owner = caller('layout-owner');
const document = { format: 'gedflow' as const, version: 2 as const, tree: { title: 'Layout tree' }, people: [], relationships: [], images: [] };
const keyFor = (id: string) => ({ sessionId: crypto.randomUUID(), treeKey: `account:${id}`,
  dataSignature: 'data-signature', settingsSignature: 'view-signature', engineVersion: 'engine-1' });

beforeAll(async () => {
  const migrations = new URL('../../../packages/db/src/migrations/', import.meta.url);
  for (const file of readdirSync(migrations).filter(name => name.endsWith('.sql')).sort()) {
    await client.executeMultiple(readFileSync(new URL(file, migrations), 'utf8'));
  }
  for (const id of ['layout-owner', 'layout-editor', 'layout-viewer', 'layout-stranger', 'layout-capacity', 'layout-author-to-delete', 'layout-view-budget', 'layout-byte-budget']) {
    await db.insert(user).values({ id, name: id, email: `${id}@example.test`, emailVerified: true });
  }
});

afterAll(() => { client.close(); try { rmSync(directory, { recursive: true, force: true }); } catch (error) {
  if (!['EBUSY', 'EPERM'].includes((error as NodeJS.ErrnoException).code || '')) throw error;
} });

test('an account layout remains available in another session long after the previous session TTL', async () => {
  const { id } = await owner.tree.create({ title: 'Durable layout', data: document });
  const firstDeviceKey = keyFor(id);
  const layout = { nodes: [], links: [], marker: 'accepted-positioning' };
  expect(await owner.layoutCache.save({ ...firstDeviceKey, layout })).toEqual({ saved: true });
  await pruneExpiredLayoutSnapshots(new Date(Date.now() + 365 * 24 * 60 * 60_000));
  const secondSession = caller('layout-owner');
  expect(await secondSession.layoutCache.load({ ...firstDeviceKey, sessionId: crypto.randomUUID() })).toEqual(layout);
});

test('shared positioning is available to editors and stops being accessible immediately after revocation', async () => {
  const { id } = await owner.tree.create({ title: 'Shared positioning', data: document });
  const key = keyFor(id), layout = { nodes: [], privateMarker: 'shared-full-layout' };
  const editor = caller('layout-editor'), viewer = caller('layout-viewer'), stranger = caller('layout-stranger');
  for (const [role, target] of [
    ['editor', editor], ['viewer', viewer],
  ] as const) {
    const invitation = await owner.sharing.invite({ treeId: id, role, maxUsers: 1 });
    const request = await target.sharing.accept({ token: invitation.token });
    await owner.sharing.approveRequest({ treeId: id, requestId: request.requestId! });
  }
  expect(await owner.layoutCache.save({ ...key, layout })).toEqual({ saved: true });
  expect(await editor.layoutCache.load({ ...key, sessionId: crypto.randomUUID() })).toEqual(layout);
  expect(await editor.layoutCache.save({ ...key, layout: { ...layout, marker: 'editor-positioning' } })).toEqual({ saved: true });
  expect(await owner.layoutCache.load(key)).toEqual({ ...layout, marker: 'editor-positioning' });
  for (const denied of [viewer, stranger, caller()]) {
    expect(await denied.layoutCache.load(key)).toBeNull();
    expect(await denied.layoutCache.save({ ...key, layout: { privateMarker: 'overwrite' } })).toEqual({ saved: false });
  }
  await owner.sharing.changeRole({ treeId: id, userId: 'layout-editor', role: 'viewer' });
  expect(await editor.layoutCache.load(key)).toBeNull();
  expect(await editor.layoutCache.save({ ...key, layout: {} })).toEqual({ saved: false });
  await owner.sharing.removeMember({ treeId: id, userId: 'layout-editor' });
  expect(await editor.layoutCache.load(key)).toBeNull();
  expect((await exportAccountData('layout-editor')).layouts).toEqual([]);
});

test('owner account export includes the tree positioning even when last saved by an editor', async () => {
  const { id } = await owner.tree.create({ title: 'Editor-authored positioning', data: document });
  const key = keyFor(id), layout = { nodes: [], marker: 'positioning-owned-by-tree' };
  const editor = caller('layout-editor');
  const invite = await owner.sharing.invite({ treeId: id, role: 'editor', maxUsers: 1 });
  const request = await editor.sharing.accept({ token: invite.token });
  await owner.sharing.approveRequest({ treeId: id, requestId: request.requestId! });
  expect(await editor.layoutCache.save({ ...key, layout })).toEqual({ saved: true });
  expect((await exportAccountData('layout-owner')).layouts).toContainEqual({ treeKey: key.treeKey, layout });
});

test('compatibility checks still reject different data, view settings and layout engines', async () => {
  const { id } = await owner.tree.create({ title: 'Compatibility', data: document });
  const key = keyFor(id), layout = { nodes: [], marker: 'compatible-layout' };
  expect(await owner.layoutCache.save({ ...key, layout })).toEqual({ saved: true });
  for (const field of ['dataSignature', 'settingsSignature', 'engineVersion'] as const) {
    expect(await owner.layoutCache.load({ ...key, [field]: 'different' })).toBeNull();
  }
  expect(await owner.layoutCache.load({ ...key, sessionId: crypto.randomUUID() })).toEqual(layout);
  expect(await owner.layoutCache.save({ ...key, treeKey: 'guest:current', layout })).toEqual({ saved: false });
  expect(await owner.layoutCache.load({ ...key, treeKey: 'guest:current' })).toBeNull();
});

test('switching views retains each accepted positioning across sessions and only replaces the matching view data', async () => {
  const { id } = await owner.tree.create({ title: 'Several saved views', data: document });
  const viewA = keyFor(id), viewB = { ...viewA, settingsSignature: 'other-root-depth-and-mode' };
  const layoutA = { marker: 'accepted-view-A', nodes: [] }, layoutB = { marker: 'accepted-view-B', nodes: [] };
  expect(await owner.layoutCache.save({ ...viewA, layout: layoutA })).toEqual({ saved: true });
  expect(await owner.layoutCache.save({ ...viewB, layout: layoutB })).toEqual({ saved: true });
  const anotherSession = caller('layout-owner');
  expect(await anotherSession.layoutCache.load({ ...viewA, sessionId: crypto.randomUUID() })).toEqual(layoutA);
  const changedA = { ...viewA, dataSignature: 'changed-tree-data' };
  expect(await anotherSession.layoutCache.save({ ...changedA, layout: { ...layoutA, marker: 'new-view-A' } })).toEqual({ saved: true });
  expect(await anotherSession.layoutCache.load(viewA)).toBeNull();
  expect(await anotherSession.layoutCache.load(changedA)).toEqual({ ...layoutA, marker: 'new-view-A' });
  expect(await anotherSession.layoutCache.load(viewB)).toEqual(layoutB);
  expect((await client.execute({ sql: 'SELECT id FROM layout_snapshot WHERE tree_id=?', args: [id] })).rows).toHaveLength(2);
});

test('editor account deletion retains the tree layout and tree deletion cascades through saved positions', async () => {
  const { id } = await owner.tree.create({ title: 'Tree-bound lifespan', data: document });
  const key = keyFor(id), layout = { nodes: [{ personId: 'position-fixture', x: 120, y: 80 }] };
  const editor = caller('layout-author-to-delete');
  const invitation = await owner.sharing.invite({ treeId: id, role: 'editor', maxUsers: 1 });
  const request = await editor.sharing.accept({ token: invitation.token });
  await owner.sharing.approveRequest({ treeId: id, requestId: request.requestId! });
  expect(await editor.layoutCache.save({ ...key, layout })).toEqual({ saved: true });
  await deleteAccountData('layout-author-to-delete');
  expect(await owner.layoutCache.load(key)).toEqual(layout);
  expect((await client.execute({ sql: 'SELECT user_id, expires_at FROM layout_snapshot WHERE tree_id=?', args: [id] })).rows[0]).toMatchObject({ user_id: null, expires_at: null });
  const positions = await client.execute({ sql: 'SELECT p.person_id FROM layout_position p JOIN layout_snapshot s ON s.id=p.snapshot_id WHERE s.tree_id=?', args: [id] });
  expect(positions.rows).toHaveLength(1);
  expect(await owner.tree.delete({ id })).toEqual({ deleted: true });
  expect(await owner.layoutCache.load(key)).toBeNull();
  expect((await client.execute({ sql: 'SELECT id FROM layout_snapshot WHERE tree_id=?', args: [id] })).rows).toHaveLength(0);
  expect((await client.execute({ sql: 'SELECT person_id FROM layout_position WHERE person_id=?', args: ['position-fixture'] })).rows).toHaveLength(0);
});

test('saved account layouts are not evicted or refused at the former global snapshot quota', async () => {
  const ids = Array.from({ length: 1001 }, (_, index) => `capacity-tree-${index}`);
  for (let offset = 0; offset < ids.length; offset += 100) {
    await db.insert(genealogyTree).values(ids.slice(offset, offset + 100).map(id => ({ id, ownerUserId: 'layout-capacity', title: id, data: document })));
  }
  for (let offset = 0; offset < 1000; offset += 100) {
    await db.insert(layoutSnapshot).values(ids.slice(offset, Math.min(1000, offset + 100)).map(id => ({
      id: `snapshot-${id}`, treeId: id, treeKey: `account:${id}`, userId: 'layout-capacity', sessionId: crypto.randomUUID(),
      dataSignature: 'data-signature', settingsSignature: 'view-signature', engineVersion: 'engine-1',
      layout: { marker: id }, lastActivityAt: new Date(), expiresAt: null,
    })));
  }
  const capacityOwner = caller('layout-capacity');
  expect(await capacityOwner.layoutCache.save({ ...keyFor(ids[1000]!), layout: { marker: 'latest-tree' } })).toEqual({ saved: true });
  expect(await capacityOwner.layoutCache.load(keyFor(ids[0]!))).toEqual({ marker: ids[0] });
  expect((await client.execute("SELECT id FROM layout_snapshot WHERE user_id='layout-capacity'")).rows).toHaveLength(1001);
});

test('a tree view budget rejects new variants without evicting accepted positioning or blocking updates', async () => {
  const budgetOwner = caller('layout-view-budget');
  const { id } = await budgetOwner.tree.create({ title: 'Many view variants', data: document });
  const key = keyFor(id);
  for (let index = 0; index < 64; index++) {
    await db.insert(layoutSnapshot).values({ id: `budget-${index}`, treeId: id, treeKey: key.treeKey,
      userId: 'layout-view-budget', sessionId: crypto.randomUUID(), dataSignature: key.dataSignature,
      settingsSignature: `view-${index}`, engineVersion: key.engineVersion, layout: { marker: `accepted-${index}` },
      lastActivityAt: new Date(), expiresAt: null });
  }
  await expect(budgetOwner.layoutCache.save({ ...key, settingsSignature: 'view-65', layout: { marker: 'extra' } })).rejects.toThrow('64');
  expect(await budgetOwner.layoutCache.load({ ...key, settingsSignature: 'view-0' })).toEqual({ marker: 'accepted-0' });
  expect(await budgetOwner.layoutCache.save({ ...key, settingsSignature: 'view-0', dataSignature: 'updated-data', layout: { marker: 'updated-existing-view' } })).toEqual({ saved: true });
  expect(await budgetOwner.layoutCache.load({ ...key, settingsSignature: 'view-0', dataSignature: 'updated-data' })).toEqual({ marker: 'updated-existing-view' });
  expect((await client.execute({ sql: 'SELECT id FROM layout_snapshot WHERE tree_id=?', args: [id] })).rows).toHaveLength(64);
});

test('the per-tree layout byte budget measures UTF-8 growth and allows smaller replacements without eviction', async () => {
  const budgetOwner = caller('layout-byte-budget');
  const { id } = await budgetOwner.tree.create({ title: 'Layout bytes', data: document });
  const key = keyFor(id);
  // Each JSON document contains 3,999,986 ASCII bytes plus 14 envelope bytes.
  // Build the fixture in SQLite instead of shipping 64 MB through the test API.
  for (let index = 0; index < 16; index++) await client.execute({
    sql: `INSERT INTO layout_snapshot (id,tree_id,session_id,user_id,tree_key,data_signature,settings_signature,engine_version,layout,last_activity_at,expires_at)
      VALUES (?,?,?,?,?,?,?,?,json_object('padding',replace(hex(zeroblob(3999986)),'00','x')),0,NULL)`,
    args: [`byte-budget-${index}`, id, crypto.randomUUID(), 'layout-byte-budget', key.treeKey, key.dataSignature, `byte-view-${index}`, key.engineVersion],
  });
  await expect(budgetOwner.layoutCache.save({ ...key, settingsSignature: 'extra-view', layout: { marker: 'new-view' } })).rejects.toThrow('64 MB');
  await expect(budgetOwner.layoutCache.save({ ...key, settingsSignature: 'byte-view-0',
    layout: { padding: `${'x'.repeat(3_999_986)}é` } })).rejects.toThrow('64 MB');
  expect(await budgetOwner.layoutCache.save({ ...key, settingsSignature: 'byte-view-0', layout: { marker: 'smaller' } })).toEqual({ saved: true });
  expect(await budgetOwner.layoutCache.save({ ...key, settingsSignature: 'extra-view', layout: { marker: 'new-view' } })).toEqual({ saved: true });
  expect(await budgetOwner.layoutCache.load({ ...key, settingsSignature: 'byte-view-0' })).toEqual({ marker: 'smaller' });
  expect((await client.execute({ sql: 'SELECT id FROM layout_snapshot WHERE tree_id=?', args: [id] })).rows).toHaveLength(17);
  // Migrated layouts may already exceed the new aggregate budget. Replacing
  // one with a smaller layout must still allow gradual reductions.
  await client.execute({ sql: "UPDATE layout_snapshot SET layout=json_object('padding',replace(hex(zeroblob(4999986)),'00','x')) WHERE tree_id=? AND settings_signature=?",
    args: [id, 'extra-view'] });
  expect(await budgetOwner.layoutCache.save({ ...key, settingsSignature: 'extra-view',
    layout: { padding: 'x'.repeat(4_499_986) } })).toEqual({ saved: true });
});

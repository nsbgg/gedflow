import { beforeAll, afterAll, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const directory = mkdtempSync(join(tmpdir(), 'gedflow-invitation-links-'));
process.env.DATABASE_URL = `file:${join(directory, 'test.db').replaceAll('\\', '/')}`;
process.env.BETTER_AUTH_SECRET = 'synthetic-invitation-secret-never-production-1234';
process.env.BETTER_AUTH_URL = 'http://localhost:3000';
process.env.CORS_ORIGIN = 'http://localhost:3001';
process.env.NODE_ENV = 'test';
for (const name of Object.keys(process.env)) if (name.startsWith('GEDFLOW_SMTP_') || name.startsWith('GEDFLOW_EMAIL_')) delete process.env[name];
const { db } = await import('@gedflow/db');
const { user } = await import('@gedflow/db/schema/auth');
const { appRouter } = await import('@gedflow/api/routers/index');
const client = db.$client;
const caller = (id?: string) => appRouter.createCaller({ auth: null, session: id ? { user: { id } } : null, headers: new Headers() } as any);
const document = { format: 'gedflow' as const, version: 3 as const, tree: { title: 'Private invitation tree' }, people: [], relationships: [], images: [] };
async function fixture(suffix: string) {
  const ids = ['owner', 'first', 'second', 'third', 'unverified'].map(role => `${suffix}-${role}`);
  for (const id of ids) await db.insert(user).values({ id, name: id, email: `${id}@example.test`, emailVerified: !id.endsWith('unverified') });
  const [ownerId, firstId, secondId, thirdId, unverifiedId] = ids as [string, string, string, string, string];
  const owner = caller(ownerId), first = caller(firstId), second = caller(secondId), third = caller(thirdId), unverified = caller(unverifiedId);
  const { id: treeId } = await owner.tree.create({ title: document.tree.title, data: document });
  return { owner, first, second, third, unverified, treeId, ownerId, firstId, secondId, thirdId };
}
beforeAll(async () => {
  const migrations = new URL('../../../packages/db/src/migrations/', import.meta.url);
  for (const file of readdirSync(migrations).filter(name => name.endsWith('.sql')).sort()) await client.executeMultiple(readFileSync(new URL(file, migrations), 'utf8'));
});
afterAll(() => { client.close(); try { rmSync(directory, { recursive: true, force: true }); } catch (error) { if (!['EBUSY', 'EPERM'].includes((error as NodeJS.ErrnoException).code || '')) throw error; } });

test('a forwarded email-free link creates account-bound requests without private access until owner approval', async () => {
  const { owner, first, second, unverified, treeId, firstId } = await fixture('approval');
  const link = await owner.sharing.invite({ treeId, role: 'editor', maxUsers: 2 });
  expect(link.maxUsers).toBe(2);
  expect(link.approvedUsers).toBe(0);
  expect(link.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(JSON.stringify(await owner.sharing.list({ treeId }))).not.toContain(link.token);
  const request = await first.sharing.accept({ token: link.token });
  expect(request.status).toBe('pending');
  expect(request.treeId).toBeUndefined();
  expect(await first.tree.get({ id: treeId })).toBeNull();
  expect(await first.tree.list()).toEqual([]);
  await expect(first.tree.historyExport({ treeId })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  await expect(unverified.sharing.accept({ token: link.token })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  await expect(caller().sharing.accept({ token: link.token })).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  await expect(second.sharing.requestStatus({ requestId: request.requestId! })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  await expect(second.sharing.approveRequest({ treeId, requestId: request.requestId! })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  const ownerList = await owner.sharing.list({ treeId });
  expect(ownerList.requests).toEqual([expect.objectContaining({ id: request.requestId, userId: firstId, invitationId: link.id, status: 'pending' })]);
  await owner.sharing.approveRequest({ treeId, requestId: request.requestId! });
  expect(await first.sharing.requestStatus({ requestId: request.requestId! })).toMatchObject({ status: 'approved', treeId, role: 'editor' });
  expect((await first.tree.get({ id: treeId }))!.role).toBe('editor');
});

test('only approved distinct accounts consume capacity and racing approvals cannot overbook a link', async () => {
  const { owner, first, second, treeId, ownerId } = await fixture('capacity');
  const link = await owner.sharing.invite({ treeId, role: 'viewer', maxUsers: 1 });
  const a = await first.sharing.accept({ token: link.token });
  const duplicate = await first.sharing.accept({ token: link.token });
  const b = await second.sharing.accept({ token: link.token });
  expect(duplicate).toEqual(a);
  expect((await owner.sharing.list({ treeId })).invitations[0]!.approvedUsers).toBe(0);
  const outcomes = await Promise.allSettled([a, b].map(request => owner.sharing.approveRequest({ treeId, requestId: request.requestId! })));
  expect(outcomes.filter(result => result.status === 'fulfilled')).toHaveLength(1);
  expect(outcomes.filter(result => result.status === 'rejected')).toHaveLength(1);
  const admitted = [await first.tree.get({ id: treeId }), await second.tree.get({ id: treeId })];
  expect(admitted.filter(Boolean)).toHaveLength(1);
  const listing = await owner.sharing.list({ treeId });
  expect(listing.invitations[0]!.approvedUsers).toBe(1);
  expect(listing.members.filter(member => member.userId !== ownerId)).toHaveLength(1);
  const winner = outcomes.find(result => result.status === 'fulfilled') as PromiseFulfilledResult<Awaited<ReturnType<typeof owner.sharing.approveRequest>>>;
  await owner.sharing.approveRequest({ treeId, requestId: winner.value.requestId! });
  expect((await owner.sharing.list({ treeId })).invitations[0]!.approvedUsers).toBe(1);
});

test('rejecting, revoking or expiring an invitation never grants access and does not remove existing members', async () => {
  const { owner, first, second, third, treeId } = await fixture('lifecycle');
  const link = await owner.sharing.invite({ treeId, role: 'editor', maxUsers: 2 });
  const a = await first.sharing.accept({ token: link.token });
  const b = await second.sharing.accept({ token: link.token });
  await owner.sharing.rejectRequest({ treeId, requestId: b.requestId! });
  expect(await second.sharing.requestStatus({ requestId: b.requestId! })).toEqual({ requestId: b.requestId, status: 'rejected' });
  await expect(owner.sharing.approveRequest({ treeId, requestId: b.requestId! })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  await owner.sharing.approveRequest({ treeId, requestId: a.requestId! });
  const c = await third.sharing.accept({ token: link.token });
  await owner.sharing.revokeInvitation({ treeId, id: link.id });
  expect((await first.sharing.requestStatus({ requestId: a.requestId! })).status).toBe('approved');
  expect((await third.sharing.requestStatus({ requestId: c.requestId! })).status).toBe('revoked');
  await expect(owner.sharing.approveRequest({ treeId, requestId: c.requestId! })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  expect((await first.tree.get({ id: treeId }))!.role).toBe('editor');
  expect(await third.tree.get({ id: treeId })).toBeNull();
  const expired = await owner.sharing.invite({ treeId, role: 'viewer', maxUsers: 1 });
  const pending = await third.sharing.accept({ token: expired.token });
  await client.execute({ sql: 'UPDATE genealogy_tree_invitation SET expires_at=? WHERE id=?', args: [Date.now() - 1, expired.id] });
  expect((await third.sharing.requestStatus({ requestId: pending.requestId! })).status).toBe('revoked');
  await expect(owner.sharing.approveRequest({ treeId, requestId: pending.requestId! })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  await expect(second.sharing.accept({ token: expired.token })).rejects.toMatchObject({ code: 'FORBIDDEN' });
});

test('member removal keeps consumed capacity and stale requests cannot restore access or upgrade roles', async () => {
  const { owner, first, second, treeId, firstId } = await fixture('removal');
  const viewerLink = await owner.sharing.invite({ treeId, role: 'viewer', maxUsers: 1 });
  const editorLink = await owner.sharing.invite({ treeId, role: 'editor', maxUsers: 1 });
  const viewerRequest = await first.sharing.accept({ token: viewerLink.token });
  const olderEditorRequest = await first.sharing.accept({ token: editorLink.token });
  await owner.sharing.approveRequest({ treeId, requestId: viewerRequest.requestId! });
  await owner.sharing.approveRequest({ treeId, requestId: olderEditorRequest.requestId! });
  expect((await first.tree.get({ id: treeId }))!.role).toBe('viewer');
  expect((await owner.sharing.list({ treeId })).invitations.find(invite => invite.id === editorLink.id)!.approvedUsers).toBe(0);
  await owner.sharing.removeMember({ treeId, userId: firstId });
  expect(await first.tree.get({ id: treeId })).toBeNull();
  expect((await first.sharing.accept({ token: viewerLink.token })).status).toBe('revoked');
  await expect(owner.sharing.approveRequest({ treeId, requestId: olderEditorRequest.requestId! })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  await expect(second.sharing.accept({ token: viewerLink.token })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  expect((await owner.sharing.list({ treeId })).invitations.find(invite => invite.id === viewerLink.id)!.approvedUsers).toBe(1);
  expect(await first.tree.get({ id: treeId })).toBeNull();
});

test('existing members cannot gain a role from another link and concurrent duplicate-account reviews consume one slot', async () => {
  const { owner, first, second, treeId } = await fixture('duplicate-account');
  const viewerLink = await owner.sharing.invite({ treeId, role: 'viewer', maxUsers: 2 });
  const editorLink = await owner.sharing.invite({ treeId, role: 'editor', maxUsers: 2 });
  const a = await first.sharing.accept({ token: viewerLink.token });
  const b = await first.sharing.accept({ token: editorLink.token });
  await Promise.all([a, b].map(request => owner.sharing.approveRequest({ treeId, requestId: request.requestId! })));
  expect((await owner.sharing.list({ treeId })).invitations.reduce((total, link) => total + link.approvedUsers, 0)).toBe(1);
  expect((await first.tree.get({ id: treeId }))!.role).toBe('viewer');
  expect(await first.sharing.accept({ token: editorLink.token })).toMatchObject({ status: 'approved', role: 'viewer' });
  const pending = await second.sharing.accept({ token: editorLink.token });
  for (const action of [
    () => first.sharing.invite({ treeId, role: 'editor', maxUsers: 1 }),
    () => first.sharing.list({ treeId }),
    () => first.sharing.approveRequest({ treeId, requestId: pending.requestId! }),
    () => first.sharing.rejectRequest({ treeId, requestId: pending.requestId! }),
    () => first.sharing.revokeInvitation({ treeId, id: editorLink.id }),
  ]) await expect(action()).rejects.toMatchObject({ code: 'NOT_FOUND' });
  expect(await second.tree.get({ id: treeId })).toBeNull();
});

test('link capacity inputs are bounded and requests cannot be reviewed under another tree', async () => {
  const { owner, first, treeId } = await fixture('validation');
  for (const maxUsers of [0, -1, 1001, 1.5]) await expect(owner.sharing.invite({ treeId, role: 'viewer', maxUsers })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  const link = await owner.sharing.invite({ treeId, role: 'viewer' });
  expect(link.maxUsers).toBe(1);
  const request = await first.sharing.accept({ token: link.token });
  const other = await owner.tree.create({ title: 'Other private tree', data: document });
  await expect(owner.sharing.approveRequest({ treeId: other.id, requestId: request.requestId! })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  await expect(owner.sharing.rejectRequest({ treeId: other.id, requestId: request.requestId! })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  expect(await first.sharing.requestStatus({ requestId: request.requestId! })).toEqual({ requestId: request.requestId, status: 'pending' });
});

test('a failed membership write rolls back approval capacity and the pending request can be retried', async () => {
  const { owner, first, treeId, firstId } = await fixture('rollback');
  const link = await owner.sharing.invite({ treeId, role: 'editor', maxUsers: 1 });
  const request = await first.sharing.accept({ token: link.token });
  // Inject a failure at the persistence boundary after the quota update. This
  // exercises the actual transaction rather than mocking router internals.
  const quotedTreeId = treeId.replaceAll("'", "''");
  await client.execute(`CREATE TRIGGER fail_invitation_member_insert BEFORE INSERT ON genealogy_tree_member
    WHEN NEW.tree_id='${quotedTreeId}' AND NEW.user_id='rollback-first'
    BEGIN SELECT RAISE(ABORT, 'Synthetic invitation membership failure'); END`);
  try {
    await expect(owner.sharing.approveRequest({ treeId, requestId: request.requestId! })).rejects.toThrow();
    const listing = await owner.sharing.list({ treeId });
    expect(listing.invitations.find(invite => invite.id === link.id)!.approvedUsers).toBe(0);
    expect(listing.members.some(member => member.userId === firstId)).toBe(false);
    expect(await first.tree.get({ id: treeId })).toBeNull();
    expect(await first.sharing.requestStatus({ requestId: request.requestId! })).toEqual({ requestId: request.requestId, status: 'pending' });
  } finally { await client.execute('DROP TRIGGER fail_invitation_member_insert'); }
  await owner.sharing.approveRequest({ treeId, requestId: request.requestId! });
  expect((await owner.sharing.list({ treeId })).invitations.find(invite => invite.id === link.id)!.approvedUsers).toBe(1);
  expect((await first.tree.get({ id: treeId }))!.role).toBe('editor');
  expect(await first.sharing.requestStatus({ requestId: request.requestId! })).toMatchObject({ status: 'approved', treeId, role: 'editor' });
});

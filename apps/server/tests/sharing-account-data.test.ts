import { beforeAll, afterAll, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const directory = mkdtempSync(join(tmpdir(), 'gedflow-sharing-account-'));
process.env.DATABASE_URL = `file:${join(directory, 'audit.db').replaceAll('\\', '/')}`;
process.env.BETTER_AUTH_SECRET = 'synthetic-sharing-account-secret-never-live-123';
process.env.BETTER_AUTH_URL = 'http://localhost:3000';
process.env.CORS_ORIGIN = 'http://localhost:3001';
process.env.NODE_ENV = 'test';
for (const name of Object.keys(process.env)) if (name.startsWith('GEDFLOW_SMTP_') || name.startsWith('GEDFLOW_EMAIL_')) delete process.env[name];
const { db } = await import('@gedflow/db');
const { user } = await import('@gedflow/db/schema/auth');
const { appRouter } = await import('@gedflow/api/routers/index');
const { exportAccountData, deleteAccountData } = await import('@gedflow/api/services/account-data');
const caller = (id: string) => appRouter.createCaller({ auth: null, session: { user: { id } }, headers: new Headers() } as never);
const owner = caller('sharing-export-owner');
const applicant = caller('sharing-export-applicant');
let treeId: string;
beforeAll(async () => {
  const migrations = new URL('../../../packages/db/src/migrations/', import.meta.url);
  for (const file of readdirSync(migrations).filter(name => name.endsWith('.sql')).sort()) await db.$client.executeMultiple(readFileSync(new URL(file, migrations), 'utf8'));
  for (const id of ['sharing-export-owner', 'sharing-export-applicant', 'sharing-export-other']) await db.insert(user).values({ id, name: id, email: `${id}@example.test`, emailVerified: true });
  treeId = (await owner.tree.create({ title: 'Private export fixture', data: { format: 'gedflow', version: 3, tree: { title: 'Private export fixture' }, people: [], relationships: [], images: [] } })).id;
});
afterAll(() => { db.$client.close(); try { rmSync(directory, { recursive: true, force: true }); } catch (error) { if (!['EBUSY', 'EPERM'].includes((error as NodeJS.ErrnoException).code || '')) throw error; } });

test('account archives contain limited-link and own join-request metadata without invitation secrets', async () => {
  const invite = await owner.sharing.invite({ treeId, role: 'editor', maxUsers: 2 });
  const requested = await applicant.sharing.accept({ token: invite.token });
  const archive = await exportAccountData('sharing-export-owner');
  expect(archive.invitations[0]).toMatchObject({ treeId, maxUsers: 2, approvedUsers: 0 });
  expect('joinRequests' in archive && archive.joinRequests).toEqual(expect.arrayContaining([expect.objectContaining({ id: requested.requestId, treeId, status: 'pending' })]));
  expect(JSON.stringify(archive)).not.toContain(invite.token);
  expect(JSON.stringify(archive)).not.toContain('tokenHash');
  const own = await exportAccountData('sharing-export-applicant');
  expect(own.trees).toHaveLength(0);
  expect('joinRequests' in own && own.joinRequests).toEqual(expect.arrayContaining([expect.objectContaining({ id: requested.requestId })]));
  expect('joinRequests' in own && (own.joinRequests as Array<unknown>)[0]).not.toHaveProperty('treeId');
  const unrelated = await exportAccountData('sharing-export-other');
  expect(JSON.stringify(unrelated)).not.toContain(requested.requestId!);
});

test('account deletion removes its join requests and owned-tree invitation data', async () => {
  await deleteAccountData('sharing-export-applicant');
  expect((await owner.sharing.list({ treeId })).requests).toHaveLength(0);
  await deleteAccountData('sharing-export-owner');
  for (const table of ['genealogy_tree', 'genealogy_tree_invitation', 'genealogy_tree_join_request', 'genealogy_tree_member']) {
    expect((await db.$client.execute(`SELECT count(*) AS n FROM ${table}`)).rows[0]!.n).toBe(0);
  }
});

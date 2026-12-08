import { beforeAll, afterAll, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const directory = mkdtempSync(join(tmpdir(), 'gedflow-account-data-'));
process.env.DATABASE_URL = `file:${join(directory, 'test.db').replaceAll('\\', '/')}`;
process.env.BETTER_AUTH_SECRET = 'synthetic-account-data-test-secret-at-least-32';
process.env.BETTER_AUTH_URL = 'http://localhost:3000';
process.env.CORS_ORIGIN = 'http://localhost:3001';
process.env.NODE_ENV = 'test';
for (const name of Object.keys(process.env)) if (name.startsWith('GEDFLOW_SMTP_') || name.startsWith('GEDFLOW_EMAIL_')) delete process.env[name];
const { db } = await import('@gedflow/db');
const { auth } = await import('@gedflow/auth');
const { appRouter } = await import('@gedflow/api/routers/index');
const { createMcpToken, authenticateMcpToken } = await import('@gedflow/api/services/mcp-tokens');
const client = (db as any).$client;
const password = 'synthetic-test-password-123';
const document = { format: 'gedflow' as const, version: 3 as const, tree: { title: 'Private tree' }, people: [], relationships: [], images: [] };
let owner: any, other: any;
let nextIp = 1;
async function createUser(name: string) {
  const response = await auth.handler(new Request('http://localhost:3000/api/auth/sign-up/email', {
    method: 'POST', headers: { Origin: 'http://localhost:3001', 'Content-Type': 'application/json', 'x-gedflow-client-ip': `192.0.2.${nextIp++}` },
    body: JSON.stringify({ name, email: `${name}@example.test`, password }),
  }));
  expect(response.status).toBe(200);
  const headers = new Headers({ Cookie: response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ') });
  const session = await auth.api.getSession({ headers });
  if (!session) throw new Error('Test signup did not create an authenticated session');
  return { id: session.user.id, headers, cookie: headers.get('cookie'), caller: appRouter.createCaller({ auth: null, session, headers }) };
}
beforeAll(async () => {
  const migrations = new URL('../../../packages/db/src/migrations/', import.meta.url);
  for (const file of readdirSync(migrations).filter(name => name.endsWith('.sql')).sort()) await client.executeMultiple(readFileSync(new URL(file, migrations), 'utf8'));
  owner = await createUser('owner'); other = await createUser('other');
});
afterAll(() => { client.close(); try { rmSync(directory, { recursive: true, force: true }); } catch (error) { if (!['EBUSY', 'EPERM'].includes((error as NodeJS.ErrnoException).code || '')) throw error; } });

test('account export requires the password, isolates owners and omits credentials', async () => {
  const tree = await owner.caller.tree.create({ title: 'Private tree', data: document });
  await owner.caller.tree.update({ id: tree.id, expectedRevision: 0, operation: 'update_tree', title: 'Renamed tree', data: document });
  await other.caller.tree.create({ title: 'Other private tree', data: document });
  const connection = await createMcpToken(owner.id, { name: 'Private connection', canWrite: true, expiresAt: null });
  await expect(owner.caller.account.export({ password: 'wrong-password' })).rejects.toThrow('Confirm');
  const archive = await owner.caller.account.export({ password });
  expect(archive.profile.id).toBe(owner.id);
  expect(archive.trees).toHaveLength(1);
  expect(archive.trees[0].id).toBe(tree.id);
  expect(archive.trees[0].history.entries.length).toBeGreaterThan(0);
  expect(archive.connections[0].name).toBe('Private connection');
  const encoded = JSON.stringify(archive);
  expect(encoded).not.toContain('Other private tree');
  expect(encoded).not.toContain(connection.token);
  for (const forbidden of ['tokenHash', 'backupCodes', 'secret', 'publicKey', 'accessToken', 'refreshToken', 'password']) {
    expect(encoded).not.toContain(`"${forbidden}"`);
  }
  await expect(appRouter.createCaller({ auth: null, session: null, headers: new Headers() }).account.export({ password })).rejects.toThrow('Authentication');
  await expect(owner.caller.account.export({ password, userId: other.id } as any)).rejects.toThrow();
});

test('account deletion confirms intent, rolls back on failure and revokes credentials', async () => {
  const target = await createUser('delete-owner');
  const tree = await target.caller.tree.create({ title: 'Delete this tree', data: { ...document,
    people: [{ id: 'private-person', gender: 'U', names: [{ type: 'birth', value: 'Private Person' }], events: [], notes: ['Private note'], residences: [], media: [], rawData: {} }],
    images: [{ id: 'private-image', personId: 'private-person', src: 'test:image', name: 'Private portrait' }],
  } });
  const key = await createMcpToken(target.id, { name: 'To revoke', canWrite: true, expiresAt: null });
  await client.execute({ sql: 'INSERT INTO verification (id,identifier,value,expires_at) VALUES (?,?,?,?)', args: ['delete-reset', 'reset-password:test-only', target.id, Date.now() + 60_000] });
  await client.execute({ sql: 'INSERT INTO two_factor (id,user_id,secret,backup_codes,verified) VALUES (?,?,?,?,1)', args: ['delete-totp', target.id, 'encrypted-secret', 'encrypted-codes'] });
  await client.execute({ sql: 'INSERT INTO passkey (id,user_id,public_key,credential_id,counter,device_type,backed_up) VALUES (?,?,?,?,0,?,0)', args: ['delete-passkey', target.id, 'public-test-key', 'delete-credential', 'singleDevice'] });
  await client.execute({ sql: 'INSERT INTO genealogy_date (id,original) VALUES (?,?)', args: [`${tree.id}:removed-relationship:start`, '01.01.1900'] });
  await expect(target.caller.account.delete({ password, confirmation: 'wrong' } as any)).rejects.toThrow();
  await expect(target.caller.account.delete({ password: 'wrong-password', confirmation: 'DELETE' })).rejects.toThrow('Confirm');
  await client.execute("CREATE TRIGGER reject_account_delete BEFORE DELETE ON user WHEN OLD.name='delete-owner' BEGIN SELECT RAISE(ABORT,'test-only delete failure'); END");
  await expect(target.caller.account.delete({ password, confirmation: 'DELETE' })).rejects.toThrow();
  expect((await target.caller.tree.list()).length).toBe(1);
  expect(await authenticateMcpToken(key.token)).not.toBeNull();
  await client.execute('DROP TRIGGER reject_account_delete');
  expect(await target.caller.account.delete({ password, confirmation: 'DELETE' })).toEqual({ deleted: true });
  expect(await auth.api.getSession({ headers: target.headers })).toBeNull();
  expect(await authenticateMcpToken(key.token)).toBeNull();
  expect((await client.execute("SELECT count(*) AS count FROM verification WHERE id='delete-reset'")).rows[0].count).toBe(0);
  for (const table of ['genealogy_tree_history', 'genealogy_tree_history_object', 'genealogy_person', 'genealogy_image']) {
    expect((await client.execute({ sql: `SELECT count(*) AS count FROM ${table} WHERE tree_id=?`, args: [tree.id] })).rows[0].count).toBe(0);
  }
  expect((await client.execute({ sql: 'SELECT count(*) AS count FROM genealogy_tree WHERE id=?', args: [tree.id] })).rows[0].count).toBe(0);
  for (const table of ['user', 'session', 'account', 'two_factor', 'passkey', 'mcp_token']) {
    const field = table === 'user' ? 'id' : 'user_id';
    expect((await client.execute({ sql: `SELECT count(*) AS count FROM ${table} WHERE ${field}=?`, args: [target.id] })).rows[0].count).toBe(0);
  }
  expect((await client.execute({ sql: 'SELECT count(*) AS count FROM genealogy_date WHERE id=?', args: [`${tree.id}:removed-relationship:start`] })).rows[0].count).toBe(0);
  expect((await other.caller.tree.list()).length).toBe(1);
});

test('account password checks are limited per account, including wrong attempts', async () => {
  const target = await createUser('limited-owner');
  for (let index = 0; index < 5; index++) await expect(target.caller.account.export({ password: 'wrong-password' })).rejects.toThrow('Confirm');
  await expect(target.caller.account.export({ password })).rejects.toThrow('Too many attempts');
});

test('both account actions reject missing sessions even with the correct password', async () => {
  const anonymous = appRouter.createCaller({ auth: null, session: null, headers: new Headers() });
  await expect(anonymous.account.export({ password })).rejects.toThrow('Authentication required');
  await expect(anonymous.account.delete({ password, confirmation: 'DELETE' })).rejects.toThrow('Authentication required');
});

test('both account actions revalidate expired and revoked sessions', async () => {
  for (const state of ['expired', 'revoked'] as const) {
    const target = await createUser(`${state}-owner`);
    // The caller deliberately retains the once-valid request context. The
    // operation must still verify the authoritative session a second time.
    if (state === 'expired') await client.execute({ sql: 'UPDATE session SET expires_at=? WHERE user_id=?', args: [Date.now() - 60_000, target.id] });
    else await client.execute({ sql: 'DELETE FROM session WHERE user_id=?', args: [target.id] });
    await expect(target.caller.account.export({ password })).rejects.toThrow('Confirm');
    await expect(target.caller.account.delete({ password, confirmation: 'DELETE' })).rejects.toThrow('Confirm');
    expect((await client.execute({ sql: 'SELECT count(*) AS count FROM user WHERE id=?', args: [target.id] })).rows[0].count).toBe(1);
  }
});

test('session identity must match the account even when both accounts share a test password', async () => {
  const target = await createUser('identity-owner');
  const differentSession = await auth.api.getSession({ headers: other.headers });
  const mismatched = appRouter.createCaller({ auth: null, session: differentSession, headers: target.headers });
  await expect(mismatched.account.export({ password })).rejects.toThrow('Confirm');
  await expect(mismatched.account.delete({ password, confirmation: 'DELETE' })).rejects.toThrow('Confirm');
  expect((await client.execute({ sql: 'SELECT count(*) AS count FROM user WHERE id IN (?,?)', args: [target.id, other.id] })).rows[0].count).toBe(2);
});

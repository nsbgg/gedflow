import { beforeAll, afterAll, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const directory = mkdtempSync(join(tmpdir(), 'gedflow-database-serialization-'));
process.env.DATABASE_URL = `file:${join(directory, 'test.db').replaceAll('\\', '/')}`;
process.env.BETTER_AUTH_SECRET = 'synthetic-serialization-test-secret-123456';
process.env.BETTER_AUTH_URL = 'http://localhost:3000';
process.env.CORS_ORIGIN = 'http://localhost:3001';
process.env.NODE_ENV = 'test';
const { db } = await import('@gedflow/db');
const { user } = await import('@gedflow/db/schema/auth');
const { eq } = await import('../../../packages/db/node_modules/drizzle-orm');
const client = db.$client;

beforeAll(async () => {
  const migrations = new URL('../../../packages/db/src/migrations/', import.meta.url);
  for (const file of readdirSync(migrations).filter(name => name.endsWith('.sql')).sort()) {
    await client.executeMultiple(readFileSync(new URL(file, migrations), 'utf8'));
  }
});

afterAll(() => {
  client.close();
  try { rmSync(directory, { recursive: true, force: true }); }
  catch (error) { if (!['EBUSY', 'EPERM'].includes((error as NodeJS.ErrnoException).code || '')) throw error; }
});

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(complete => { resolve = complete; });
  return { promise, resolve };
}

test('a direct auth-style write and a simultaneous transaction both finish without losing either result', async () => {
  const id = 'concurrent-user';
  await db.insert(user).values({ id, name: 'Before', email: 'concurrent@example.invalid', emailVerified: false });
  const entered = deferred(), release = deferred();
  const inside = db.transaction(async tx => {
    await tx.update(user).set({ name: 'Saved by transaction' }).where(eq(user.id, id));
    entered.resolve();
    await release.promise;
  });
  await entered.promise;
  // Better Auth also performs plain db.update calls, outside a transaction.
  const outside = db.update(user).set({ emailVerified: true }).where(eq(user.id, id)).then(() => undefined);
  const completed = Promise.allSettled([inside, outside]);
  // Let both calls reach the driver while the transaction owns the write lock.
  try { await Bun.sleep(5); } finally { release.resolve(); }
  const results = await completed;
  expect(results.map(result => result.status)).toEqual(['fulfilled', 'fulfilled']);
  expect(await db.select({ name: user.name, verified: user.emailVerified }).from(user).where(eq(user.id, id)))
    .toEqual([{ name: 'Saved by transaction', verified: true }]);
});

test('a rolled-back transaction releases a waiting direct write and later transactions still run', async () => {
  const id = 'rollback-user';
  await db.insert(user).values({ id, name: 'Before rollback', email: 'rollback@example.invalid', emailVerified: false });
  const entered = deferred(), release = deferred();
  const inside = db.transaction(async tx => {
    await tx.update(user).set({ name: 'Must roll back' }).where(eq(user.id, id));
    entered.resolve();
    await release.promise;
    throw new Error('Synthetic transaction failure');
  });
  await entered.promise;
  const outside = db.update(user).set({ emailVerified: true }).where(eq(user.id, id)).then(() => undefined);
  const completed = Promise.allSettled([inside, outside]);
  try { await Bun.sleep(5); } finally { release.resolve(); }
  const results = await completed;
  expect(results.map(result => result.status)).toEqual(['rejected', 'fulfilled']);
  if (results[0]!.status === 'rejected') expect(String(results[0]!.reason)).toContain('Synthetic transaction failure');
  expect(await db.select({ name: user.name, verified: user.emailVerified }).from(user).where(eq(user.id, id)))
    .toEqual([{ name: 'Before rollback', verified: true }]);
  await db.transaction(async tx => { await tx.update(user).set({ name: 'Saved after rollback' }).where(eq(user.id, id)); });
  expect(await db.select({ name: user.name }).from(user).where(eq(user.id, id))).toEqual([{ name: 'Saved after rollback' }]);
});

test('nested transaction savepoints preserve the outer transaction when the inner edit rolls back', async () => {
  const id = 'nested-user';
  await db.insert(user).values({ id, name: 'Before nesting', email: 'nested@example.invalid', emailVerified: false });
  const observed = await db.transaction(async tx => {
    await tx.update(user).set({ name: 'Outer edit' }).where(eq(user.id, id));
    await expect(tx.transaction(async nested => {
      await nested.update(user).set({ name: 'Inner edit must roll back' }).where(eq(user.id, id));
      throw new Error('Synthetic nested failure');
    })).rejects.toThrow('Synthetic nested failure');
    const [person] = await tx.select({ name: user.name }).from(user).where(eq(user.id, id));
    await tx.update(user).set({ emailVerified: true }).where(eq(user.id, id));
    return person;
  });
  expect(observed).toEqual({ name: 'Outer edit' });
  expect(await db.select({ name: user.name, verified: user.emailVerified }).from(user).where(eq(user.id, id)))
    .toEqual([{ name: 'Outer edit', verified: true }]);
});

test('closing an unfinished public client transaction rolls back and releases its waiting write', async () => {
  const id = 'closed-transaction-user';
  await db.insert(user).values({ id, name: 'Before close', email: 'closed@example.invalid', emailVerified: false });
  const transaction = await client.transaction();
  await transaction.execute({ sql: 'UPDATE user SET name=? WHERE id=?', args: ['Uncommitted edit', id] });
  const outside = db.update(user).set({ emailVerified: true }).where(eq(user.id, id)).then(() => undefined);
  const completed = Promise.allSettled([outside]);
  try { await Bun.sleep(5); } finally { transaction.close(); }
  expect((await completed).map(result => result.status)).toEqual(['fulfilled']);
  expect(await db.select({ name: user.name, verified: user.emailVerified }).from(user).where(eq(user.id, id)))
    .toEqual([{ name: 'Before close', verified: true }]);
});

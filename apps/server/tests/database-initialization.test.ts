import { afterAll, expect, test } from 'bun:test';
import { createClient } from '@libsql/client';
import { mkdtempSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initializeLocalDatabase } from '@gedflow/db/initialize';

const directory = mkdtempSync(join(tmpdir(), 'gedflow-db-init-'));
const migrationCount = (JSON.parse(readFileSync(new URL('../../../packages/db/src/migrations/meta/_journal.json', import.meta.url), 'utf8')) as { entries: unknown[] }).entries.length;
afterAll(() => {
  try { rmSync(directory, { recursive: true, force: true }); }
  catch (error) {
    // The Windows libsql driver can retain a file handle until process exit.
    if (!['EBUSY', 'EPERM'].includes((error as NodeJS.ErrnoException).code || '')) throw error;
  }
});

test('first start creates the schema and repeat starts preserve data', async () => {
  const path = join(directory, 'fresh.db');
  const url = `file:${path.replaceAll('\\', '/')}`;
  expect(existsSync(path)).toBe(false);
  const client = createClient({ url });
  try {
    await client.execute('PRAGMA foreign_keys=ON');
    expect(await initializeLocalDatabase(client, url)).toBe(true);
    const { rows } = await client.execute("SELECT name FROM sqlite_master WHERE type='table'");
    const names = rows.map(row => row.name);
    for (const table of ['user', 'session', 'account', 'passkey', 'two_factor', 'genealogy_person', 'genealogy_tree', 'genealogy_tree_member', 'genealogy_tree_invitation', 'genealogy_tree_join_request', 'genealogy_tree_history', 'layout_snapshot', 'mcp_token', 'genealogy_research_note', 'genealogy_research_media']) {
      expect(names).toContain(table);
    }
    expect((await client.execute('SELECT * FROM __drizzle_migrations')).rows).toHaveLength(migrationCount);
    expect((await client.execute('PRAGMA table_info(two_factor)')).rows.map(row => row.name)).toContain('locked_until');
    await client.execute("INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES ('persisted', 'Test', 'test@example.test', 0, 0, 0)");
  } finally { client.close(); }

  const reopened = createClient({ url });
  try {
    expect(await initializeLocalDatabase(reopened, url)).toBe(false);
    expect((await reopened.execute('SELECT id FROM user')).rows[0]?.id).toBe('persisted');
    expect((await reopened.execute('SELECT * FROM __drizzle_migrations')).rows).toHaveLength(migrationCount);
  } finally { reopened.close(); }
});

test('existing schemas are left unchanged, including databases created with db:push', async () => {
  const url = `file:${join(directory, 'existing.db').replaceAll('\\', '/')}`;
  const client = createClient({ url });
  try {
    await client.execute('CREATE TABLE existing_data (value text)');
    expect(await initializeLocalDatabase(client, url)).toBe(false);
    expect((await client.execute("SELECT name FROM sqlite_master WHERE type='table'")).rows.map(row => row.name)).toEqual(['existing_data']);
  } finally { client.close(); }
});

test('remote databases are not queried or initialized', async () => {
  const client = { execute() { throw new Error('Unexpected remote access'); } };
  expect(await initializeLocalDatabase(client as any, 'libsql://example.test')).toBe(false);
});

test('initialization errors are propagated so startup cannot proceed', async () => {
  const url = `file:${join(directory, 'failed.db').replaceAll('\\', '/')}`;
  const client = createClient({ url });
  try {
    await expect(initializeLocalDatabase(client, url, join(directory, 'missing-migrations'))).rejects.toThrow();
    expect((await client.execute("SELECT name FROM sqlite_master WHERE type='table'")).rows).toHaveLength(0);
  } finally { client.close(); }
});

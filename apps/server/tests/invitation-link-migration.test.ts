import { expect, test } from 'bun:test';
import { createClient } from '@libsql/client';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('limited link migration invalidates legacy email invitations while preserving existing memberships and cascades', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'gedflow-invitation-migration-'));
  const client = createClient({ url: `file:${join(directory, 'test.db').replaceAll('\\', '/')}` });
  const migrations = new URL('../../../packages/db/src/migrations/', import.meta.url);
  try {
    await client.execute('PRAGMA foreign_keys=ON');
    for (const file of readdirSync(migrations).filter(name => name.endsWith('.sql') && name < '0013_').sort()) await client.executeMultiple(readFileSync(new URL(file, migrations), 'utf8'));
    for (const id of ['legacy-owner', 'legacy-editor']) await client.execute({ sql: 'INSERT INTO user(id,name,email,email_verified,created_at,updated_at) VALUES (?,?,?,1,0,0)', args: [id, id, `${id}@example.test`] });
    await client.execute("INSERT INTO genealogy_tree(id,owner_user_id,title,data) VALUES ('legacy-tree','legacy-owner','Private legacy tree','{}')");
    await client.execute("INSERT INTO genealogy_tree_member(tree_id,user_id,role) VALUES ('legacy-tree','legacy-editor','editor')");
    await client.execute({ sql: 'INSERT INTO genealogy_tree_invitation(id,tree_id,created_by,email,role,token_hash,expires_at) VALUES (?,?,?,?,?,?,?)', args: ['legacy-link', 'legacy-tree', 'legacy-owner', 'legacy-editor@example.test', 'editor', 'legacy-hash', Date.now() + 86400_000] });
    const transaction = await client.transaction('write');
    try {
      for (const statement of readFileSync(new URL('0013_limited_invitation_links.sql', migrations), 'utf8').split('--> statement-breakpoint').map(value => value.trim()).filter(Boolean)) await transaction.execute(statement);
      await transaction.commit();
    } catch (error) { await transaction.rollback(); throw error; }
    finally { transaction.close(); }
    const legacy = (await client.execute('SELECT email,revoked_at,max_users,approved_users FROM genealogy_tree_invitation')).rows[0]!;
    expect(legacy.email).toBe('');
    expect(Number(legacy.revoked_at)).toBeGreaterThan(0);
    expect(legacy.max_users).toBe(1);
    expect(legacy.approved_users).toBe(0);
    expect((await client.execute('SELECT user_id,role FROM genealogy_tree_member')).rows.map(row => ({ user_id: row.user_id, role: row.role }))).toEqual([{ user_id: 'legacy-editor', role: 'editor' }]);
    await client.execute("INSERT INTO genealogy_tree_join_request(id,tree_id,invitation_id,user_id) VALUES ('pending','legacy-tree','legacy-link','legacy-editor')");
    expect((await client.execute('PRAGMA foreign_key_check')).rows).toHaveLength(0);
    await client.execute("DELETE FROM user WHERE id='legacy-owner'");
    for (const table of ['genealogy_tree', 'genealogy_tree_member', 'genealogy_tree_invitation', 'genealogy_tree_join_request']) expect((await client.execute(`SELECT count(*) AS n FROM ${table}`)).rows[0]!.n).toBe(0);
    expect((await client.execute('SELECT id FROM user')).rows.map(row => row.id)).toEqual(['legacy-editor']);
  } finally {
    client.close();
    try { rmSync(directory, { recursive: true, force: true }); } catch (error) { if (!['EBUSY', 'EPERM'].includes((error as NodeJS.ErrnoException).code || '')) throw error; }
  }
});

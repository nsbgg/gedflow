import { expect, test } from 'bun:test';
import { createClient } from '@libsql/client';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('the permanent layout migration preserves the latest existing owner geometry and restores tree cascades', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'gedflow-layout-migration-'));
  const client = createClient({ url: `file:${join(directory, 'migration.db').replaceAll('\\', '/')}` });
  const migrations = new URL('../../../packages/db/src/migrations/', import.meta.url);
  try {
    await client.execute('PRAGMA foreign_keys=ON');
    for (const file of readdirSync(migrations).filter(name => name.endsWith('.sql') && name < '0011_').sort()) {
      await client.executeMultiple(readFileSync(new URL(file, migrations), 'utf8'));
    }
    for (const id of ['legacy-owner', 'legacy-other']) await client.execute({
      sql: 'INSERT INTO user (id,name,email,email_verified,created_at,updated_at) VALUES (?,?,?,1,0,0)',
      args: [id, id, `${id}@example.test`],
    });
    await client.execute({ sql: 'INSERT INTO genealogy_tree (id,owner_user_id,title,data) VALUES (?,?,?,?)', args: ['legacy-tree', 'legacy-owner', 'Existing tree', '{}'] });
    const seed = async (id: string, userId: string | null, treeKey: string, activity: number, settingsSignature = 'same-settings') => {
      await client.execute({
        sql: 'INSERT INTO layout_snapshot (id,session_id,user_id,tree_key,data_signature,settings_signature,engine_version,layout,last_activity_at,expires_at) VALUES (?,?,?,?,?,?,?,?,?,0)',
        args: [id, crypto.randomUUID(), userId, treeKey, 'same-data', settingsSignature, 'engine-1', JSON.stringify({ marker: id }), activity],
      });
      await client.execute({ sql: 'INSERT INTO layout_position (snapshot_id,person_id,x,y) VALUES (?,?,?,?)', args: [id, 'original-person', activity, 80] });
    };
    await seed('owner-older', 'legacy-owner', 'account:legacy-tree', 100);
    await seed('owner-latest-expired', 'legacy-owner', 'account:legacy-tree', 200);
    await seed('owner-other-view-expired', 'legacy-owner', 'account:legacy-tree', 150, 'other-view');
    await seed('other-user-untrusted', 'legacy-other', 'account:legacy-tree', 500);
    await seed('orphan-snapshot', 'legacy-owner', 'account:missing-tree', 600);
    await seed('guest-snapshot', null, 'guest:current', 700);

    // Test the production migration inside a transaction with foreign keys ON;
    // disabling foreign keys inside a migration transaction would be ineffective.
    const transaction = await client.transaction('write');
    try {
      const migration = readFileSync(new URL('0011_permanent_tree_layout.sql', migrations), 'utf8');
      for (const statement of migration.split('--> statement-breakpoint').map(value => value.trim()).filter(Boolean)) await transaction.execute(statement);
      await transaction.commit();
    } catch (error) { await transaction.rollback(); throw error; }
    finally { transaction.close(); }
    const rows = await client.execute('SELECT id,tree_id,expires_at,layout FROM layout_snapshot ORDER BY id');
    expect(rows.rows).toHaveLength(2);
    expect(rows.rows[0]).toMatchObject({ id: 'owner-latest-expired', tree_id: 'legacy-tree', expires_at: null });
    expect(JSON.parse(String(rows.rows[0]!.layout))).toEqual({ marker: 'owner-latest-expired' });
    expect(rows.rows[1]).toMatchObject({ id: 'owner-other-view-expired', tree_id: 'legacy-tree', expires_at: null });
    expect((await client.execute('SELECT snapshot_id,person_id,x,y FROM layout_position ORDER BY snapshot_id')).rows.map(row => ({
      snapshot_id: row.snapshot_id, person_id: row.person_id, x: row.x, y: row.y,
    }))).toEqual([
      { snapshot_id: 'owner-latest-expired', person_id: 'original-person', x: 200, y: 80 },
      { snapshot_id: 'owner-other-view-expired', person_id: 'original-person', x: 150, y: 80 },
    ]);
    expect((await client.execute('PRAGMA foreign_key_check')).rows).toHaveLength(0);
    await client.execute({ sql: 'DELETE FROM genealogy_tree WHERE id=?', args: ['legacy-tree'] });
    expect((await client.execute('SELECT id FROM layout_snapshot')).rows).toHaveLength(0);
    expect((await client.execute('SELECT snapshot_id FROM layout_position')).rows).toHaveLength(0);
  } finally {
    client.close();
    try { rmSync(directory, { recursive: true, force: true }); } catch (error) {
      if (!['EBUSY', 'EPERM'].includes((error as NodeJS.ErrnoException).code || '')) throw error;
    }
  }
});

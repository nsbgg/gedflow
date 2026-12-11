import { expect, test } from 'bun:test';
import { createClient } from '@libsql/client';
import { readFileSync, readdirSync } from 'node:fs';

test('date cleanup migration removes old orphan values and preserves every supported live date reference', async () => {
  const client = createClient({ url: ':memory:' });
  try {
    await client.execute('PRAGMA foreign_keys=ON');
    const migrations = new URL('../../../packages/db/src/migrations/', import.meta.url);
    for (const file of readdirSync(migrations).filter(name => name.endsWith('.sql') && name < '0012').sort()) await client.executeMultiple(readFileSync(new URL(file, migrations), 'utf8'));
    await client.execute("INSERT INTO user (id,name,email) VALUES ('migration-owner','Synthetic owner','dates@example.test')");
    await client.execute("INSERT INTO genealogy_tree (id,owner_user_id,title,data) VALUES ('retained-tree','migration-owner','Synthetic tree','{}')");
    await client.execute("INSERT INTO genealogy_person (id,tree_id) VALUES ('retained-person','retained-tree')");
    const kept = ['event', 'relationship-start', 'relationship-end', 'name-from', 'name-to', 'residence-from', 'residence-to'];
    for (const id of [...kept, 'orphan-no-owner', 'deleted-tree:relationship:start']) await client.execute({ sql: 'INSERT INTO genealogy_date (id,original) VALUES (?,?)', args: [id, '1900'] });
    await client.execute("INSERT INTO genealogy_person_event (id,person_id,type,date_id) VALUES ('event','retained-person','BIRT','event')");
    await client.execute("INSERT INTO genealogy_relationship (id,tree_id,type,start_date_id,end_date_id) VALUES ('relationship','retained-tree','partner','relationship-start','relationship-end')");
    await client.execute("INSERT INTO genealogy_person_name (id,person_id,from_date_id,to_date_id) VALUES ('name','retained-person','name-from','name-to')");
    await client.execute("INSERT INTO genealogy_person_residence (id,person_id,from_date_id,to_date_id) VALUES ('residence','retained-person','residence-from','residence-to')");
    const migrate = () => client.executeMultiple(readFileSync(new URL('0012_orphan_dates_cleanup.sql', migrations), 'utf8'));
    expect((await client.execute('SELECT id FROM genealogy_date')).rows).toHaveLength(9);
    await migrate();
    expect((await client.execute('SELECT id FROM genealogy_date ORDER BY id')).rows.map(row => row.id)).toEqual([...kept].sort());
    expect((await client.execute('PRAGMA foreign_key_check')).rows).toHaveLength(0);
    await migrate();
    expect((await client.execute('SELECT id FROM genealogy_date')).rows).toHaveLength(7);
    await client.execute("DELETE FROM genealogy_tree WHERE id='retained-tree'");
    await migrate();
    expect((await client.execute('SELECT id FROM genealogy_date')).rows).toHaveLength(0);
  } finally { client.close(); }
});

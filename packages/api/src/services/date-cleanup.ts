import type { db } from '@gedflow/db';
import { sql } from 'drizzle-orm';

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Capture candidates before their owning records are deleted or replaced. */
export async function collectTreeDateIds(tx: Transaction, treeId: string): Promise<string[]> {
  const rows = await tx.all<{ id: string }>(sql`
    SELECT d.id FROM genealogy_date d WHERE
      substr(d.id,1,length(${treeId})+1) = ${treeId} || ':'
      OR d.id IN (
        SELECT e.date_id FROM genealogy_person_event e JOIN genealogy_person p ON p.id=e.person_id WHERE p.tree_id=${treeId}
        UNION SELECT r.start_date_id FROM genealogy_relationship r WHERE r.tree_id=${treeId}
        UNION SELECT r.end_date_id FROM genealogy_relationship r WHERE r.tree_id=${treeId}
        UNION SELECT n.from_date_id FROM genealogy_person_name n JOIN genealogy_person p ON p.id=n.person_id WHERE p.tree_id=${treeId}
        UNION SELECT n.to_date_id FROM genealogy_person_name n JOIN genealogy_person p ON p.id=n.person_id WHERE p.tree_id=${treeId}
        UNION SELECT r.from_date_id FROM genealogy_person_residence r JOIN genealogy_person p ON p.id=r.person_id WHERE p.tree_id=${treeId}
        UNION SELECT r.to_date_id FROM genealogy_person_residence r JOIN genealogy_person p ON p.id=r.person_id WHERE p.tree_id=${treeId}
      )`);
  return rows.map(row => row.id);
}

/** References from any surviving tree take precedence over the date's ID prefix. */
export async function removeUnreferencedDates(tx: Transaction, dateIds: string[]) {
  const unique = [...new Set(dateIds)];
  for (let offset = 0; offset < unique.length; offset += 400) {
    const ids = sql.join(unique.slice(offset, offset + 400).map(id => sql`${id}`), sql`, `);
    await tx.run(sql`DELETE FROM genealogy_date WHERE id IN (${ids})
      AND NOT EXISTS (SELECT 1 FROM genealogy_person_event WHERE date_id=genealogy_date.id)
      AND NOT EXISTS (SELECT 1 FROM genealogy_relationship WHERE start_date_id=genealogy_date.id OR end_date_id=genealogy_date.id)
      AND NOT EXISTS (SELECT 1 FROM genealogy_person_name WHERE from_date_id=genealogy_date.id OR to_date_id=genealogy_date.id)
      AND NOT EXISTS (SELECT 1 FROM genealogy_person_residence WHERE from_date_id=genealogy_date.id OR to_date_id=genealogy_date.id)`);
  }
}

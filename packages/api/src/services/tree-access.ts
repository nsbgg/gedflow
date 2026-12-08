import { db } from '@gedflow/db';
import { genealogyTree, treeMember } from '@gedflow/db/schema/genealogy';
import { and, eq } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import { canonicalDocument, type CanonicalDocument } from './tree-document';
import { isPersonDeceased } from '../domain/person-life-status';
import { gedflowAbout } from '../domain/gedflow-format';

type Connection = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];
export async function treeAccess(userId: string, treeId: string, mode: 'read' | 'write' | 'owner' = 'read', connection: Connection = db) {
  const [tree] = await connection.select().from(genealogyTree).where(eq(genealogyTree.id, treeId)).limit(1);
  if (!tree) throw new TRPCError({ code: 'NOT_FOUND', message: 'Family tree not found' });
  if (tree.ownerUserId === userId) return { tree, role: 'owner' as const };
  const [member] = await connection.select().from(treeMember).where(and(eq(treeMember.treeId, treeId), eq(treeMember.userId, userId))).limit(1);
  if (!member || mode === 'owner' || (mode === 'write' && member.role !== 'editor')) {
    throw new TRPCError({ code: 'NOT_FOUND', message: 'Family tree not found' });
  }
  return { tree, role: member.role === 'editor' ? 'editor' as const : 'viewer' as const };
}

/** Build a fresh document: passthrough metadata, layouts and historical snapshots
 * can contain names even after person records have been filtered. */
export function viewerDocument(data: unknown): CanonicalDocument {
  const document = canonicalDocument.parse(data);
  const people = document.people.filter(person => isPersonDeceased({ data: {
    ...person.rawData, lifeStatus: person.lifeStatus ?? person.rawData.lifeStatus,
    living: person.isLiving ?? person.rawData.living, events: person.events,
  } })).map(person => ({ id: person.id, gender: person.gender, isLiving: false,
    names: person.names.map(name => ({ type: name.type, value: name.value })),
    events: person.events.filter(event => ['BIRT', 'BIRTH', 'DEAT', 'DEATH', 'BURI', 'BURIAL'].includes(String(event.type).toUpperCase()))
      .map(event => ({ type: event.type, ...(typeof event.date === 'string' ? { date: event.date } : {}) })),
    notes: [], residences: [], media: [], rawData: {},
  }));
  const ids = new Set(people.map(person => person.id));
  const relationships = document.relationships.filter(relation => [...relation.personIds, ...relation.childIds].every(id => ids.has(id)))
    .map(relation => ({ id: relation.id, type: relation.type, personIds: relation.personIds, childIds: relation.childIds, events: [], source: relation.source }));
  return { format: 'gedflow', version: document.version, ...(document.version === 3 ? { about: gedflowAbout } : {}), tree: { title: document.tree.title }, people, relationships, images: [] };
}

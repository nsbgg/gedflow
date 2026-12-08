import type { Data } from '../types/data';
import { fromCanonicalGenealogyTree, toCanonicalGenealogyTree, type CanonicalRelationship } from '../domain/genealogy-model';

export type RelationshipDraft = Pick<CanonicalRelationship, 'type' | 'personIds' | 'childIds' | 'subtype' | 'startDate' | 'endDate'> & { id?: string };

export const relationshipKinds = [
  { value: 'biological', label: 'Biological parent-child', type: 'parent_child', subtype: 'biological' },
  { value: 'adopted', label: 'Adoptive parent-child', type: 'parent_child', subtype: 'adopted' },
  { value: 'foster', label: 'Foster parent-child', type: 'parent_child', subtype: 'foster' },
  { value: 'step', label: 'Step-parent and child', type: 'parent_child', subtype: 'step' },
  { value: 'guardian', label: 'Guardianship', type: 'guardian', subtype: undefined },
  { value: 'partner', label: 'Partnership', type: 'partner', subtype: 'partnership' },
  { value: 'married', label: 'Marriage', type: 'partner', subtype: 'married' },
  { value: 'separated', label: 'Separated partners', type: 'partner', subtype: 'separated' },
  { value: 'divorced', label: 'Divorced partners', type: 'partner', subtype: 'divorced' },
] as const;

export function listRelationships(data: Data): CanonicalRelationship[] {
  return toCanonicalGenealogyTree(data).relationships;
}

function validateRelationships(data: Data, relationships: CanonicalRelationship[], edited: CanonicalRelationship) {
  const knownIds = new Set(data.map(person => person.id));
  const ids = [...edited.personIds, ...edited.childIds];
  if (!['partner', 'parent_child', 'guardian', 'other'].includes(edited.type)) throw new Error('Choose a supported relationship category.');
  if (new Set(ids).size !== ids.length) throw new Error('A person cannot occupy two roles in the same relationship.');
  if (ids.some(id => !knownIds.has(id))) throw new Error('A relationship participant is no longer in this tree.');
  if (edited.subtype && (edited.subtype.length > 100 || /[\u0000-\u001f]/.test(edited.subtype))) throw new Error('The relationship type must contain at most 100 characters and no control characters.');
  if ([edited.startDate, edited.endDate].some(date => date !== undefined && (date.length > 120 || /[\u0000-\u001f]/.test(date)))) throw new Error('Relationship dates must contain at most 120 characters.');
  if (edited.type === 'partner' || edited.type === 'other') {
    if (edited.personIds.length !== 2 || edited.childIds.length) throw new Error('This relationship needs two participants and no children.');
  } else if (!edited.personIds.length || edited.personIds.length > 2 || !edited.childIds.length || edited.childIds.length > 100) {
    throw new Error('Choose one or two parents or guardians and at least one child.');
  }
  const edges = new Map<string, Set<string>>();
  for (const relation of relationships) {
    if (relation.type !== 'parent_child' && relation.type !== 'guardian') continue;
    for (const parent of relation.personIds) {
      const children = edges.get(parent) || new Set<string>();
      relation.childIds.forEach(child => children.add(child));
      edges.set(parent, children);
    }
  }
  const visiting = new Set<string>(), visited = new Set<string>();
  const visit = (id: string) => {
    if (visiting.has(id)) throw new Error('This relationship would create a parent/child cycle.');
    if (visited.has(id)) return;
    visiting.add(id);
    for (const child of edges.get(id) || []) visit(child);
    visiting.delete(id);
    visited.add(id);
  };
  for (const id of edges.keys()) visit(id);
}

/** Replace one fact by stable ID, then derive every chart edge from the facts. */
export function saveRelationship(data: Data, draft: RelationshipDraft): Data {
  const tree = toCanonicalGenealogyTree(data);
  const existing = draft.id ? tree.relationships.find(relation => relation.id === draft.id) : undefined;
  if (draft.id && !existing) throw new Error('This relationship is no longer in the tree.');
  const id = existing?.id || crypto.randomUUID();
  const subtype = draft.subtype?.trim() || (draft.type === 'partner' ? 'partnership' : undefined);
  const sameIds = (left: string[], right: string[]) => JSON.stringify([...left].sort()) === JSON.stringify([...right].sort());
  const sameStructure = existing && existing.type === draft.type
    && sameIds(existing.personIds, draft.personIds) && sameIds(existing.childIds, draft.childIds);
  const relation: CanonicalRelationship = {
    ...existing, id, type: draft.type, subtype,
    personIds: [...draft.personIds], childIds: [...draft.childIds],
    startDate: draft.startDate?.trim() || undefined, endDate: draft.endDate?.trim() || undefined,
    source: 'user', events: existing?.events || [],
    // Changed participants must not merge back into an old GEDCOM family and
    // restore participants that the user just removed.
    customData: { ...existing?.customData, familyId: sameStructure ? existing.customData?.familyId || id : id },
  };
  const relationships = existing ? tree.relationships.map(item => item.id === id ? relation : item) : [...tree.relationships, relation];
  validateRelationships(data, relationships, relation);
  return fromCanonicalGenealogyTree({ ...tree, relationships });
}

export function removeRelationship(data: Data, relationshipId: string): Data {
  const tree = toCanonicalGenealogyTree(data);
  if (!tree.relationships.some(relation => relation.id === relationshipId)) throw new Error('This relationship is no longer in the tree.');
  return fromCanonicalGenealogyTree({ ...tree, relationships: tree.relationships.filter(relation => relation.id !== relationshipId) });
}

/** Remove the connection represented by one person row without deleting its family. */
export function removeRelationshipConnection(data: Data, relationshipId: string, personId: string, relatedPersonId: string): Data {
  const tree = toCanonicalGenealogyTree(data);
  const relation = tree.relationships.find(item => item.id === relationshipId);
  if (!relation) throw new Error('This relationship is no longer in the tree.');
  const knownIds = new Set(data.map(person => person.id));
  if (personId === relatedPersonId || !knownIds.has(personId) || !knownIds.has(relatedPersonId)) {
    throw new Error('A relationship participant is no longer in this tree.');
  }
  if (relation.type === 'partner' || relation.type === 'other') {
    if (relation.personIds.length !== 2 || !relation.personIds.includes(personId) || !relation.personIds.includes(relatedPersonId)) {
      throw new Error('These people do not share this relationship.');
    }
    return fromCanonicalGenealogyTree({ ...tree, relationships: tree.relationships.filter(item => item.id !== relationshipId) });
  }
  const parentId = relation.personIds.includes(personId) && relation.childIds.includes(relatedPersonId) ? personId
    : relation.personIds.includes(relatedPersonId) && relation.childIds.includes(personId) ? relatedPersonId : undefined;
  if (!parentId) throw new Error('These people do not share a parent-child connection in this relationship.');
  const childId = parentId === personId ? relatedPersonId : personId;
  const otherChildren = relation.childIds.filter(id => id !== childId);
  const otherParents = relation.personIds.filter(id => id !== parentId);
  const groups = [
    ...(otherChildren.length ? [{ personIds: [...relation.personIds], childIds: otherChildren }] : []),
    ...(otherParents.length ? [{ personIds: otherParents, childIds: [childId] }] : []),
  ];
  const replacements: CanonicalRelationship[] = groups.map((group, index) => ({
    ...relation, ...group, id: index === 0 ? relation.id : crypto.randomUUID(), source: 'user',
    // Both partitions need independent geometry: sharing the imported family
    // ID would merge their participants and recreate the removed connection.
    customData: { ...relation.customData, familyId: `edited-connection:${crypto.randomUUID()}` },
  }));
  return fromCanonicalGenealogyTree({ ...tree, relationships: tree.relationships.flatMap(item => item.id === relationshipId ? replacements : [item]) });
}

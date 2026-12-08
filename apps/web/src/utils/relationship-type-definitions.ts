import { relationshipTypeDefinitionsSchema, type RelationshipTypeDefinition } from '@gedflow/api/domain/relationship-types';
import type { Data } from '../types/data';

export type { RelationshipTypeDefinition } from '@gedflow/api/domain/relationship-types';

export function readRelationshipTypeDefinitions(document: unknown): RelationshipTypeDefinition[] {
  if (!document || typeof document !== 'object' || !('tree' in document)) return [];
  const tree = (document as { tree?: unknown }).tree;
  if (!tree || typeof tree !== 'object' || !('relationshipTypes' in tree)) return [];
  return relationshipTypeDefinitionsSchema.parse((tree as { relationshipTypes: unknown }).relationshipTypes);
}

export function readGedcomRelationshipTypeDefinitions(text: string): RelationshipTypeDefinition[] {
  const definitions: unknown[] = [];
  let inHeader = false;
  for (const line of text.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/)) {
    if (/^0\s/.test(line)) inHeader = /^0\s+HEAD\s*$/.test(line);
    const match = inHeader && line.match(/^1\s+_GEDFLOW_RELATIONSHIP_TYPE\s+(.+)$/);
    if (match) {
      try { definitions.push(JSON.parse(match[1]!)); }
      catch { throw new Error('The GEDCOM file contains an invalid custom relationship type.'); }
    }
  }
  return relationshipTypeDefinitionsSchema.parse(definitions);
}

export function saveRelationshipTypeDefinition(definitions: RelationshipTypeDefinition[], definition: RelationshipTypeDefinition, data: Data): RelationshipTypeDefinition[] {
  const previous = definitions.find(item => item.id === definition.id);
  if (previous && previous.type !== definition.type && isRelationshipTypeUsed(data, definition.id)) {
    throw new Error('This relationship type is in use. Its relationship kind cannot be changed.');
  }
  return relationshipTypeDefinitionsSchema.parse(previous
    ? definitions.map(item => item.id === definition.id ? definition : item)
    : [...definitions, definition]);
}

export function isRelationshipTypeUsed(data: Data, id: string): boolean {
  return data.some(person => Array.isArray(person.data.relations)
    && person.data.relations.some((relation: { subtype?: unknown }) => relation?.subtype === id));
}

export function removeRelationshipTypeDefinition(definitions: RelationshipTypeDefinition[], id: string, data: Data): RelationshipTypeDefinition[] {
  if (isRelationshipTypeUsed(data, id)) throw new Error('This relationship type is in use. Update its relationships before removing it.');
  return definitions.filter(item => item.id !== id);
}

/** Additional imports keep each tree's definitions even when custom IDs collide. */
export function mergeRelationshipTypeDefinitions(existing: RelationshipTypeDefinition[], imported: RelationshipTypeDefinition[], importedData: Data): {
  definitions: RelationshipTypeDefinition[]; data: Data;
} {
  const definitions = relationshipTypeDefinitionsSchema.parse(existing);
  const incoming = relationshipTypeDefinitionsSchema.parse(imported);
  const reserved = new Set([...definitions, ...incoming].map(definition => definition.id));
  const remapped = new Map<string, string>();
  for (const definition of incoming) {
    const previous = definitions.find(item => item.id === definition.id);
    if (previous?.label === definition.label && previous.type === definition.type
      && previous.pathStyle?.color === definition.pathStyle?.color
      && previous.pathStyle?.width === definition.pathStyle?.width
      && previous.pathStyle?.lineStyle === definition.pathStyle?.lineStyle) continue;
    let id = definition.id;
    if (previous) {
      do { id = `custom:${crypto.randomUUID()}`; } while (reserved.has(id));
      reserved.add(id);
      remapped.set(definition.id, id);
    }
    definitions.push({ ...definition, id });
  }
  const data = structuredClone(importedData);
  for (const person of data) {
    for (const field of ['relations', 'relationships']) {
      if (!Array.isArray(person.data[field])) continue;
      for (const relation of person.data[field]) {
        if (relation && typeof relation === 'object' && typeof relation.subtype === 'string') {
          relation.subtype = remapped.get(relation.subtype) ?? relation.subtype;
        }
      }
    }
  }
  return { definitions: relationshipTypeDefinitionsSchema.parse(definitions), data };
}

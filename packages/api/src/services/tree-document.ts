import { z } from "zod";
import { genderSchema } from "../domain/gender";
import { relationshipTypeDefinitionsSchema } from '../domain/relationship-types';
import { researchDataSchema } from '../domain/research';

export const canonicalDocument = z.object({
  format: z.literal("gedflow"),
  // The v3 interchange format adds descriptive metadata (`about`) while
  // retaining the same canonical tree payload as v2. Accept both versions
  // so newer clients can save imported trees to an account.
  version: z.union([z.literal(2), z.literal(3)]),
  tree: z.object({ title: z.string().min(1), relationshipTypes: relationshipTypeDefinitionsSchema.optional(), research: researchDataSchema.optional() }).passthrough(),
  people: z.array(z.object({
    id: z.string().min(1),
    externalId: z.string().optional(),
    gender: genderSchema,
    isLiving: z.boolean().optional(),
    lifeStatus: z.enum(['living', 'unknown', 'deceased']).optional(),
    names: z.array(z.object({ value: z.string(), type: z.string(), original: z.string().optional() }).passthrough()),
    notes: z.array(z.string()),
    events: z.array(z.record(z.string(), z.unknown())),
    residences: z.array(z.record(z.string(), z.unknown())),
    media: z.array(z.record(z.string(), z.unknown())),
    rawData: z.record(z.string(), z.unknown()),
  }).passthrough()).max(10_000),
  relationships: z.array(z.object({
    id: z.string().min(1),
    type: z.enum(["partner", "parent_child", "guardian", "other"]),
    personIds: z.array(z.string()),
    childIds: z.array(z.string()),
    subtype: z.string().optional(),
    startDate: z.string().optional(),
    endDate: z.string().optional(),
    events: z.array(z.unknown()),
    source: z.enum(["gedcom", "json", "inferred", "user"]),
    customData: z.record(z.string(), z.unknown()).optional(),
  }).passthrough()).max(20_000),
  images: z.array(z.object({ id: z.string(), personId: z.string().optional(), src: z.string(), name: z.string().optional(), mimeType: z.string().optional() }).passthrough()).max(50_000),
}).passthrough();

export type CanonicalDocument = z.infer<typeof canonicalDocument>;

export function validateDocumentReferences(document: CanonicalDocument) {
  const people = new Set(document.people.map(person => person.id));
  const relationshipTypes = new Map(document.tree.relationshipTypes?.map(definition => [definition.id, definition]) ?? []);
  if (people.size !== document.people.length) throw new Error("Person IDs must be unique");
  for (const items of [document.relationships, document.images]) {
    if (new Set(items.map(item => item.id)).size !== items.length) throw new Error("Entity IDs must be unique");
  }
  for (const relation of document.relationships) {
    if (relation.subtype?.startsWith('custom:')) {
      const definition = relationshipTypes.get(relation.subtype);
      if (!definition || definition.type !== relation.type) throw new Error('A custom relationship type must exist and match its relationship kind');
    }
    const participants = [...relation.personIds, ...relation.childIds];
    if (participants.some(id => !people.has(id))) throw new Error("All relationship participants must belong to this tree");
    if (new Set(participants).size !== participants.length) throw new Error("Relationship participants must be distinct");
    validateRelationshipRoles(relation);
  }
  validateDirectedRelationshipCycles(document);
  if (document.images.some(image => image.personId && !people.has(image.personId))) throw new Error("Image person does not belong to this tree");
  if ([...(document.tree.research?.notes ?? []), ...(document.tree.research?.media ?? [])].some(item => item.personIds.some(id => !people.has(id)))) {
    throw new Error('Research links must refer to people in this tree');
  }
}

/** Preserve imported family groups, including incomplete GEDCOM families.
 * Newly authored records use the editor's explicit participant roles. */
function validateRelationshipRoles(relation: CanonicalDocument['relationships'][number]) {
  const adults = relation.personIds.length;
  const children = relation.childIds.length;
  if (relation.type === 'partner' && (children || adults < 2 || relation.source === 'user' && adults !== 2)) {
    throw new Error('A partnership needs two participants and no child roles');
  }
  if (relation.type === 'parent_child' && (relation.source === 'user' ? !children || adults < 1 || adults > 2 : adults + children === 0)) {
    throw new Error('A parent-child relationship needs one or two adults and at least one child');
  }
  if (relation.type === 'guardian' && (!children || adults < 1 || adults > 2)) {
    throw new Error('A guardianship needs one or two guardians and at least one child');
  }
  if (relation.type === 'other' && (children || adults !== 2)) {
    throw new Error('A connection needs exactly two participants and no child roles');
  }
}

/** Use one graph node per family record to avoid a parent×child edge explosion.
 * Iterative topological sorting also handles the full 10,000-person depth. */
function validateDirectedRelationshipCycles(document: CanonicalDocument) {
  const people = new Map(document.people.map((person, index) => [person.id, index]));
  const next: number[][] = document.people.map(() => []);
  const incoming: number[] = document.people.map(() => 0);
  for (const relation of document.relationships) {
    if (relation.type !== 'parent_child' && relation.type !== 'guardian') continue;
    const family = next.length;
    next.push([]);
    incoming.push(0);
    for (const id of relation.personIds) {
      next[people.get(id)!]!.push(family);
      incoming[family] = incoming[family]! + 1;
    }
    for (const id of relation.childIds) {
      const child = people.get(id)!;
      next[family]!.push(child);
      incoming[child] = incoming[child]! + 1;
    }
  }
  const ready = incoming.flatMap((count, index) => count === 0 ? [index] : []);
  for (let cursor = 0; cursor < ready.length; cursor++) {
    for (const target of next[ready[cursor]!]!) {
      incoming[target] = incoming[target]! - 1;
      if (incoming[target] === 0) ready.push(target);
    }
  }
  if (ready.length !== next.length) throw new Error('This relationship would create an ancestry cycle or a guardianship cycle');
}

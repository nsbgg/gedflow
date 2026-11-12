import type { Data, Datum, GenealogyRelation } from "../types/data";
import { getDisplayName } from "../utils/chart-data";
import type { Gender } from "@gedflow/api/domain/gender";

export type CanonicalName = {
  value: string;
  type: string;
  original?: string;
};

export type CanonicalEvent = Record<string, unknown> & { type: string };

export type CanonicalPerson = {
  id: string;
  externalId?: string;
  gender: Gender;
  isLiving?: boolean;
  names: CanonicalName[];
  notes: string[];
  events: CanonicalEvent[];
  residences: Record<string, unknown>[];
  media: Record<string, unknown>[];
  rawData: Record<string, unknown>;
};

export type CanonicalRelationship = {
  id: string;
  type: "partner" | "parent_child" | "guardian" | "other";
  personIds: string[];
  childIds: string[];
  subtype?: string;
  startDate?: string;
  endDate?: string;
  events: unknown[];
  source: "gedcom" | "json" | "inferred" | "user";
  customData?: Record<string, unknown>;
};

export type CanonicalImage = {
  id: string;
  personId?: string;
  src: string;
  name?: string;
  mimeType?: string;
};

export type CanonicalGenealogyTree = {
  title: string;
  people: CanonicalPerson[];
  relationships: CanonicalRelationship[];
  images: CanonicalImage[];
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.map(String).filter(Boolean) : [];
}

function unique(values: string[]) {
  return [...new Set(values)];
}

function relationType(value: unknown): CanonicalRelationship["type"] {
  if (value === "partner") return "partner";
  if (value === "parent-child" || value === "parent_child" || value === "birth" || value === "adopted" || value === "foster" || value === "sealing") return "parent_child";
  if (value === "guardian") return "guardian";
  return "other";
}

function relationshipSource(value: unknown): CanonicalRelationship["source"] {
  return value === "gedcom" || value === "json" || value === "user" ? value : "inferred";
}

export function toCanonicalGenealogyTree(data: Data, title = "GedFlow family tree"): CanonicalGenealogyTree {
  const peopleById = new Map(data.map(person => [person.id, person]));
  const people: CanonicalPerson[] = data.map(person => {
    const rawData = asRecord(person.data);
    const names = Array.isArray(rawData.names)
      ? rawData.names.map((name): CanonicalName => ({ value: String(asRecord(name).value || asRecord(name).name || ""), type: String(asRecord(name).type || "birth"), original: asRecord(name).original ? String(asRecord(name).original) : undefined })).filter(name => name.value)
      : [{ value: getDisplayName(person), type: "birth", original: rawData.name ? String(rawData.name) : undefined }];
    const notes = Array.isArray(rawData.notes) ? rawData.notes.map(String) : rawData.notes ? [String(rawData.notes)] : [];
    const events = Array.isArray(rawData.events) ? rawData.events.map(asRecord).filter(event => typeof event.type === "string") as CanonicalEvent[] : [];
    const residences = Array.isArray(rawData.residences) ? rawData.residences.map(asRecord) : [];
    const media = Array.isArray(rawData.media) ? rawData.media.map(value => ({ value: String(value) })) : [];
    return {
      id: person.id,
      externalId: rawData.externalId ? String(rawData.externalId) : undefined,
      gender: person.data.gender,
      isLiving: typeof rawData.living === "boolean" ? rawData.living : undefined,
      names,
      notes,
      events,
      residences,
      media,
      rawData,
    };
  });

  const relationships: CanonicalRelationship[] = [];
  const relationshipKeys = new Set<string>();
  const relationshipIds = new Set<string>();
  const addRelationship = (relationship: CanonicalRelationship) => {
    relationship.personIds = unique(relationship.personIds).filter(id => peopleById.has(id));
    relationship.childIds = unique(relationship.childIds).filter(id => peopleById.has(id));
    if (!relationship.personIds.length && !relationship.childIds.length) return;
    const key = `${relationship.type}|${[...relationship.personIds].sort().join(",")}|${[...relationship.childIds].sort().join(",")}`;
    if (relationshipKeys.has(key)) return;
    relationshipKeys.add(key);
    const baseId = relationship.id;
    let suffix = 1;
    while (relationshipIds.has(relationship.id)) {
      relationship.id = `${baseId}:${suffix}`;
      suffix += 1;
    }
    relationshipIds.add(relationship.id);
    relationships.push(relationship);
  };

  for (const person of data) {
    const rawRelations = Array.isArray(person.data.relations) ? person.data.relations : [];
    for (const rawRelation of rawRelations) {
      const relation = asRecord(rawRelation) as Partial<GenealogyRelation> & Record<string, unknown>;
      const type = relationType(relation.type);
      const ids = asStringArray(relation.personIds);
      const childIds = type === "parent_child"
        ? ids.filter(id => peopleById.get(id)?.rels.parents.some(parentId => ids.includes(parentId)))
        : [];
      addRelationship({
        id: String(relation.familyId || `relation:${type}:${[...ids].sort().join(",")}`),
        type,
        personIds: type === "parent_child" ? ids.filter(id => !childIds.includes(id)) : ids,
        childIds,
        subtype: relation.subtype ? String(relation.subtype) : undefined,
        startDate: relation.startDate ? String(relation.startDate) : undefined,
        endDate: relation.endDate ? String(relation.endDate) : undefined,
        events: Array.isArray(relation.events) ? relation.events : [],
        source: relationshipSource(relation.source),
        customData: asRecord(relation.customData),
      });
    }

    for (const spouseId of person.rels.spouses) {
      addRelationship({ id: `partner:${[person.id, spouseId].sort().join(",")}`, type: "partner", personIds: [person.id, spouseId], childIds: [], events: [], source: "inferred" });
    }
    for (const childId of person.rels.children) {
      const child = peopleById.get(childId);
      addRelationship({ id: `parents:${[person.id, ...(child?.rels.parents || [])].sort().join(",")}`, type: "parent_child", personIds: [person.id, ...(child?.rels.parents || [])], childIds: [childId], events: [], source: "inferred" });
    }
  }

  const images = data.flatMap(person => {
    const values = Array.isArray(person.data.images) ? person.data.images : [];
    return values.map((image, index): CanonicalImage | null => {
      const value = asRecord(image);
      const src = String(value.src || value.data || "");
      return src ? { id: String(value.id || `${person.id}:image:${index}`), personId: person.id, src, name: value.name ? String(value.name) : undefined, mimeType: value.mimeType ? String(value.mimeType) : undefined } : null;
    }).filter((image): image is CanonicalImage => Boolean(image));
  });

  return { title, people, relationships, images };
}

export function fromCanonicalGenealogyTree(tree: CanonicalGenealogyTree): Data {
  const relationshipsByPerson = new Map<string, CanonicalRelationship[]>();
  for (const relationship of tree.relationships) {
    for (const personId of [...relationship.personIds, ...relationship.childIds]) {
      const values = relationshipsByPerson.get(personId) || [];
      values.push(relationship);
      relationshipsByPerson.set(personId, values);
    }
  }

  return tree.people.map(person => {
    const related = relationshipsByPerson.get(person.id) || [];
    const parents = unique(related.filter(relation => relation.type === "parent_child" && relation.childIds.includes(person.id)).flatMap(relation => relation.personIds));
    const children = unique(related.filter(relation => relation.type === "parent_child" && relation.personIds.includes(person.id)).flatMap(relation => relation.childIds));
    const spouses = unique(related.filter(relation => relation.type === "partner" && relation.personIds.includes(person.id)).flatMap(relation => relation.personIds.filter(id => id !== person.id)));
    const personImages = tree.images.filter(image => image.personId === person.id).map(image => ({ id: image.id, src: image.src, name: image.name || "Image", mimeType: image.mimeType }));
    const data: Record<string, unknown> = {
      ...person.rawData,
      gender: person.gender,
      label: person.names[0]?.value || person.id,
      names: person.names,
      notes: person.notes,
      events: person.events,
      residences: person.residences,
      media: person.media,
      images: personImages,
      relations: related,
    };
    if (person.externalId) data.externalId = person.externalId;
    if (person.isLiving !== undefined) data.living = person.isLiving;
    return { id: person.id, data: data as Datum["data"], rels: { parents, spouses, children } };
  });
}

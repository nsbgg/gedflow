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
  lifeStatus?: 'living' | 'unknown' | 'deceased';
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
  if (["parent-child", "parent_child", "birth", "adopted", "foster", "sealing", "step"].includes(String(value))) return "parent_child";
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
      lifeStatus: ['living', 'unknown', 'deceased'].includes(String(rawData.lifeStatus)) ? rawData.lifeStatus as CanonicalPerson['lifeStatus'] : undefined,
      isLiving: rawData.lifeStatus === 'unknown' ? undefined : rawData.lifeStatus === 'living' ? true : rawData.lifeStatus === 'deceased' ? false : typeof rawData.living === "boolean" ? rawData.living : undefined,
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
    const key = relationship.id;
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
      const childIds = type === "parent_child" || type === "guardian"
        ? Array.isArray(relation.childIds) ? asStringArray(relation.childIds)
          : Array.isArray(asRecord(relation.customData).childIds) ? asStringArray(asRecord(relation.customData).childIds)
          : ids.filter(id => peopleById.get(id)?.rels.parents.some(parentId => ids.includes(parentId)))
        : [];
      const eventTypes = Array.isArray(relation.events) ? relation.events.map(event => asRecord(event).type) : [];
      const subtype = relation.subtype || ({ birth: 'biological', adopted: 'adopted', foster: 'foster', step: 'step', sealing: 'sealing' } as Record<string, string>)[String(relation.type)]
        || (type === 'partner' ? eventTypes.includes('DIV') || eventTypes.includes('ANUL') ? 'divorced' : eventTypes.includes('MARR') ? 'married' : undefined : undefined);
      addRelationship({
        id: String(relation.id || `${relation.familyId || 'relation'}:${type}:${[...ids].sort().join(',')}:${subtype || ''}`),
        type,
        personIds: type === "parent_child" || type === "guardian" ? ids.filter(id => !childIds.includes(id)) : ids,
        childIds,
        subtype: subtype ? String(subtype) : undefined,
        startDate: relation.startDate ? String(relation.startDate) : undefined,
        endDate: relation.endDate ? String(relation.endDate) : undefined,
        events: Array.isArray(relation.events) ? relation.events : [],
        source: relationshipSource(relation.source),
        customData: { ...asRecord(relation.customData), ...(relation.familyId ? { familyId: relation.familyId } : {}) },
      });
    }
  }
  // Infer only missing edges after reading every explicit fact. Multiple
  // typed records between the same participants remain separate records.
  for (const person of data) {
    for (const spouseId of person.rels.spouses) {
      if (relationships.some(relation => relation.type === 'partner' && relation.personIds.includes(person.id) && relation.personIds.includes(spouseId))) continue;
      addRelationship({ id: `partner:${[person.id, spouseId].sort().join(",")}`, type: "partner", personIds: [person.id, spouseId], childIds: [], events: [], source: "inferred" });
    }
    for (const childId of person.rels.children) {
      const child = peopleById.get(childId);
      const missingParents = unique([person.id, ...(child?.rels.parents || [])]).filter(parentId =>
        !relationships.some(relation => (relation.type === 'parent_child' || relation.type === 'guardian') && relation.personIds.includes(parentId) && relation.childIds.includes(childId)));
      if (missingParents.length) addRelationship({ id: `parents:${[...missingParents].sort().join(',')}:${childId}`, type: "parent_child", personIds: missingParents, childIds: [childId], events: [], source: "inferred" });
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
  const chartFamilyId = (relation: CanonicalRelationship) => {
    if (relation.customData?.familyId) return String(relation.customData.familyId);
    // A redacted or older document can omit private family metadata. Its
    // partnership and child facts still share one visible parent unit; fact
    // IDs identify editable records, not separate copies of that geometry.
    if ((relation.type === 'partner' || relation.type === 'parent_child') && relation.personIds.length) {
      return `inferred:${[...relation.personIds].sort().map(encodeURIComponent).join(',')}`;
    }
    return relation.id;
  };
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
    const parents = unique(related.filter(relation => (relation.type === "parent_child" || relation.type === 'guardian') && relation.childIds.includes(person.id)).flatMap(relation => relation.personIds));
    const children = unique(related.filter(relation => (relation.type === "parent_child" || relation.type === 'guardian') && relation.personIds.includes(person.id)).flatMap(relation => relation.childIds));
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
      relations: related.map(relation => ({ ...relation,
        type: relation.type === 'parent_child' ? 'parent-child' : relation.type,
        familyId: chartFamilyId(relation),
        parentIds: relation.type === 'parent_child' || relation.type === 'guardian' ? relation.personIds : undefined,
        personIds: [...relation.personIds, ...relation.childIds],
      })),
    };
    if (person.externalId) data.externalId = person.externalId;
    if (person.isLiving !== undefined) data.living = person.isLiving;
    const lifeStatus = person.lifeStatus ?? data.lifeStatus;
    if (['living', 'unknown', 'deceased'].includes(String(lifeStatus))) {
      data.lifeStatus = lifeStatus;
      if (lifeStatus === 'unknown') delete data.living;
      else data.living = lifeStatus === 'living';
    }
    return { id: person.id, data: data as Datum["data"], rels: { parents, spouses, children } };
  });
}

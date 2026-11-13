import { repairDemoPortrait } from './demo-portraits';
import type { Data, Datum, GenealogyRelation } from "../types/data";
import { normalizeGender } from "@gedflow/api/domain/gender";

function cleanName(value: unknown) {
  return String(value || "")
    .replace(/\//g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function getDisplayName(person: Datum) {
  const nameParts = [
    [person.data["first name"], person.data["last name"]],
    [person.data.firstName, person.data.lastName],
  ].map((parts) => cleanName(parts.filter(Boolean).join(" ")));
  const candidates = [person.data.label, person.data.name, ...nameParts, person.data.displayName]
    .map(cleanName)
    .filter((value) => value && value !== person.id);

  return candidates[0] || "Unnamed person";
}

export function normalizeChartData(input: unknown): Data {
  if (!Array.isArray(input)) throw new Error("The tree data must be an array of people");

  const knownIds = new Set(input.map((value, index) => {
    const raw = value && typeof value === "object" ? value as Record<string, unknown> : {};
    const rawData = raw.data && typeof raw.data === "object" ? raw.data as Record<string, unknown> : {};
    return String(raw.id || rawData.id || `person-${index + 1}`);
  }));
  const uniqueKnownIds = (value: unknown, limit?: number) => {
    const ids = Array.isArray(value) ? value.map(String).filter((id) => knownIds.has(id)) : [];
    const uniqueIds = [...new Set(ids)];
    return limit === undefined ? uniqueIds : uniqueIds.slice(0, limit);
  };
  const normalizedPeople = input.map((value, index): Datum => {
    const raw = value && typeof value === "object" ? value as Record<string, unknown> : {};
    const rawData = raw.data && typeof raw.data === "object" ? raw.data as Record<string, unknown> : {};
    const rawRels = raw.rels && typeof raw.rels === "object" ? raw.rels as Record<string, unknown> : {};
    const id = String(raw.id || rawData.id || `person-${index + 1}`);
    const person = {
      ...raw,
      id,
      data: {
        ...rawData,
        gender: normalizeGender(rawData.gender),
      },
      rels: {
        // Keep every imported parent candidate. The focused tree renderer may
        // choose a display subset, but normalization must not destroy GEDCOM
        // relationships before the graph view can use them.
        parents: uniqueKnownIds(rawRels.parents),
        spouses: uniqueKnownIds(rawRels.spouses),
        children: uniqueKnownIds(rawRels.children),
      },
    } as Datum;
    const birthEvent = Array.isArray(person.data.events)
      ? person.data.events.find((event: unknown) => Boolean(event && typeof event === "object" && "type" in event && event.type === "BIRT")) as { date?: string } | undefined
      : undefined;

    return {
      ...person,
      data: { ...repairDemoPortrait(person).data, label: getDisplayName(person), birthday: person.data.birthday || birthEvent?.date || "" },
    };
  });

  // Reconcile one-sided links in both directions. This is deliberately
  // lossless: GEDCOM can describe adoption, foster, guardian, donor, and
  // other family structures that should not be discarded by a two-parent
  // display limitation.
  const peopleById = new Map(normalizedPeople.map((person) => [person.id, person]));
  for (const person of normalizedPeople) {
    for (const parentId of person.rels.parents) {
      const parent = peopleById.get(parentId);
      if (parent && !parent.rels.children.includes(person.id)) parent.rels.children.push(person.id);
    }
    for (const childId of person.rels.children) {
      const child = peopleById.get(childId);
      if (child && !child.rels.parents.includes(person.id)) child.rels.parents.push(person.id);
    }
    for (const spouseId of person.rels.spouses) {
      const spouse = peopleById.get(spouseId);
      if (spouse && !spouse.rels.spouses.includes(person.id)) spouse.rels.spouses.push(person.id);
    }
  }

  return normalizedPeople;
}

const parentChildFamilyTypes = new Set(["parent-child", "birth", "adopted", "foster", "sealing"]);

/** Remove the chosen edge from both view links and retained export metadata. */
export function removePersonRelationship(data: Data, personId: string, kind: "parents" | "spouses" | "children", relatedId: string): Data {
  const reciprocal = kind === "parents" ? "children" : kind === "children" ? "parents" : "spouses";
  const detailType = { parents: "parent", children: "child", spouses: "spouse" };
  const updated = data.map(person => {
    const edgeKind = person.id === personId ? kind : reciprocal;
    const otherId = person.id === personId ? relatedId : personId;
    const endpoint = person.id === personId || person.id === relatedId;
    const relations: GenealogyRelation[] | undefined = Array.isArray(person.data.relations) ? person.data.relations : undefined;
    return {
      ...person,
      rels: endpoint ? { ...person.rels, [edgeKind]: person.rels[edgeKind].filter(id => id !== otherId) } : person.rels,
      data: {
        ...person.data,
        ...(endpoint && Array.isArray(person.data.relationships) ? {
          relationships: person.data.relationships.filter((detail: unknown) =>
            !detail || typeof detail !== "object" || !("personId" in detail) || !("type" in detail)
            || detail.personId !== otherId || detail.type !== detailType[edgeKind]),
        } : {}),
        ...(kind === "spouses" && relations ? {
          relations: relations.flatMap(relation => {
            if (!relation || typeof relation !== "object" || !Array.isArray(relation.personIds)
              || relation.type !== "partner" || !relation.personIds.includes(personId) || !relation.personIds.includes(relatedId)) return [relation];
            // Multi-person records describe all pairs. Keep every other pair.
            const ids = [...new Set(relation.personIds)];
            return ids.flatMap((left, index) => ids.slice(index + 1).flatMap(right =>
              (left === personId && right === relatedId) || (left === relatedId && right === personId) ? [] : [{
                ...relation, personIds: [left, right],
                familyId: `${relation.familyId || "partner"}:edited:${[left, right].sort().join(":")}`,
              }]));
          }),
        } : {}),
      },
    };
  });
  return normalizeChartData(kind === "spouses" ? updated : reconcileRemovedParentFamilyMetadata(data, updated, personId, relatedId));
}

/**
 * GEDCOM family records are retained as display metadata as well as flattened
 * rels. When an editor removes one parent-child edge, split only the affected
 * GEDCOM family records so the layout converter cannot restore the removed
 * parent from that metadata. Unchanged imported families keep their exact
 * original identity and representation.
 */
export function reconcileRemovedParentFamilyMetadata(before: Data, after: Data, personAId: string, personBId: string): Data {
  const beforeById = new Map(before.map(person => [person.id, person]));
  const afterById = new Map(after.map(person => [person.id, person]));
  const affected = new Map<string, { relation: GenealogyRelation; ids: string[] }>();
  const relationKey = (relation: GenealogyRelation) => {
    const ids = Array.isArray(relation.personIds) ? relation.personIds.map(String) : [];
    return `${relation.type}|${relation.familyId || ""}|${[...ids].sort().join(",")}`;
  };

  for (const person of before) {
    const relations = Array.isArray(person.data.relations) ? person.data.relations as GenealogyRelation[] : [];
    for (const relation of relations) {
      if (!relation || !parentChildFamilyTypes.has(relation.type)) continue;
      const ids = Array.isArray(relation.personIds) ? relation.personIds.map(String) : [];
      if (!ids.includes(personAId) || !ids.includes(personBId)) continue;
      affected.set(relationKey(relation), { relation, ids });
    }
  }
  if (!affected.size) return after;

  const replacements = new Map<string, GenealogyRelation[]>();
  for (const [key, { relation, ids }] of affected) {
    const children = ids.filter(id => beforeById.get(id)?.rels.parents.some(parentId => ids.includes(parentId)));
    const originalParents = ids.filter(id => !children.includes(id));
    const groups = new Map<string, { parents: string[]; children: string[] }>();
    for (const childId of children) {
      const currentParents = (afterById.get(childId)?.rels.parents || []).filter(parentId => ids.includes(parentId));
      if (!currentParents.length) continue;
      const groupKey = [...currentParents].sort().join(",");
      const group = groups.get(groupKey) || { parents: currentParents, children: [] };
      group.children.push(childId);
      groups.set(groupKey, group);
    }

    const baseFamilyId = relation.familyId || `inferred:${[...ids].sort().join(",")}`;
    replacements.set(key, [...groups.values()].map(({ parents, children: childIds }) => {
      const unchangedParentSet = parents.length === originalParents.length
        && [...parents].sort().every((id, index) => id === [...originalParents].sort()[index]);
      return {
        ...relation,
        familyId: unchangedParentSet ? relation.familyId : `${baseFamilyId}:edited-parents:${[...parents].sort().join(",")}`,
        personIds: [...ids.filter(id => parents.includes(id)), ...childIds],
      };
    }));
  }

  return after.map(person => {
    const currentRelations = Array.isArray(person.data.relations) ? person.data.relations as GenealogyRelation[] : [];
    let changed = false;
    const nextRelations: GenealogyRelation[] = [];
    const seen = new Set<string>();
    for (const relation of currentRelations) {
      const key = relationKey(relation);
      if (!replacements.has(key)) {
        nextRelations.push(relation);
        continue;
      }
      changed = true;
      for (const replacement of replacements.get(key) || []) {
        if (!replacement.personIds.includes(person.id)) continue;
        const replacementKey = `${relationKey(replacement)}|${replacement.personIds.join(",")}`;
        if (seen.has(replacementKey)) continue;
        seen.add(replacementKey);
        nextRelations.push(replacement);
      }
    }
    return changed ? { ...person, data: { ...person.data, relations: nextRelations } } : person;
  });
}

import type { Data } from "../types/data";

export type ObservablePerson = {
  id: string;
  name: string;
  birth?: string;
  gender?: string;
  rank: number | null;
};

export type ObservableFamily = {
  id: string;
  spouses: string[];
  children: string[];
  status: "married" | "divorced" | "partnership";
};

export type ObservableFamilyModel = {
  individuals: ObservablePerson[];
  families: ObservableFamily[];
};

function relationStatus(relation: any): ObservableFamily["status"] {
  if (relation.type === 'other') return 'partnership';
  if (relation.type === 'partner' && typeof relation.subtype === 'string') {
    if (relation.subtype === 'divorced' || relation.subtype === 'separated') return 'divorced';
    if (relation.subtype === 'married') return 'married';
    return 'partnership';
  }
  const events = Array.isArray(relation?.events) ? relation.events : [];
  if (events.some((event: any) => event?.type === "DIV" || event?.type === "ANUL")) return "divorced";
  if (events.some((event: any) => event?.type === "MARR")) return "married";
  return "partnership";
}

/**
 * The notebook does not layout flattened rels. It layouts explicit FAM
 * records. GEDCOM imports already retain familyId/personIds on data.relations;
 * JSON data can be converted losslessly from the reciprocal rels as a fallback.
 */
export function toObservableFamilyModel(data: Data): ObservableFamilyModel {
  const byId = new Map(data.map(person => [person.id, person]));
  const familyMap = new Map<string, ObservableFamily>();
  const ensure = (id: string, status: ObservableFamily["status"] = "partnership") => {
    const existing = familyMap.get(id);
    if (existing) {
      if (status === "divorced" || (status === "married" && existing.status === "partnership")) existing.status = status;
      return existing;
    }
    const family = { id, spouses: [], children: [], status } as ObservableFamily;
    familyMap.set(id, family);
    return family;
  };
  const addUnique = (values: string[], id: string) => {
    if (byId.has(id) && !values.includes(id)) values.push(id);
  };

  for (const person of data) {
    const relations = Array.isArray(person.data.relations) ? person.data.relations : [];
    for (const relation of relations) {
      const ids = Array.isArray(relation?.personIds) ? relation.personIds.map(String) : [];
      if (!ids.length) continue;
      const familyId = String(relation.familyId || `inferred:${[...ids].sort().join(",")}`);
      const family = ensure(familyId, relationStatus(relation));
      if (relation.type === "partner" || relation.type === 'other') {
        for (const id of ids) addUnique(family.spouses, id);
      } else if (["parent-child", "parent_child", "birth", "adopted", "foster", "sealing", "step", "guardian"].includes(relation.type)) {
        const explicitChildren = Array.isArray(relation.childIds) ? relation.childIds : undefined;
        for (const id of ids) {
          const candidate = byId.get(id);
          if (explicitChildren ? explicitChildren.includes(id) : candidate?.rels.parents.some(parentId => ids.includes(parentId))) addUnique(family.children, id);
        }
        for (const id of ids) {
          const candidate = byId.get(id);
          if (candidate && !family.children.includes(id)) addUnique(family.spouses, id);
        }
      }
    }
  }

  // Preserve relations for JSON data and repair one-sided GEDCOM-derived links.
  for (const child of data) {
    const parents = child.rels.parents.filter(id => byId.has(id));
    if (!parents.length) continue;
    // Removing an imported parent creates a temporary single-parent family.
    // When both parents return, attach the child to their shared family again
    // instead of keeping that temporary route alongside an inferred one.
    if (parents.length === 2) {
      const splitFamilies = [...familyMap.values()].filter(family =>
        family.id.includes(":edited-parents:") && family.children.includes(child.id)
        && family.spouses.length < parents.length && family.spouses.every(id => parents.includes(id))
      );
      if (splitFamilies.length) {
        const matchesParents = (family: ObservableFamily) => family.spouses.length === parents.length
          && parents.every(id => family.spouses.includes(id));
        const originalFamily = splitFamilies.map(family => familyMap.get(family.id.split(":edited-parents:")[0]!))
          .find((family): family is ObservableFamily => Boolean(family && matchesParents(family)));
        const sharedFamily = originalFamily || [...familyMap.values()].find(matchesParents)
          || ensure(`inferred:${[...parents].sort().join(",")}`);
        for (const parentId of parents) addUnique(sharedFamily.spouses, parentId);
        addUnique(sharedFamily.children, child.id);
        for (const family of splitFamilies) {
          family.children = family.children.filter(id => id !== child.id);
          if (!family.children.length) familyMap.delete(family.id);
        }
      }
    }
    const alreadyExplicit = [...familyMap.values()].some(family =>
      family.children.includes(child.id) && parents.every(parentId => family.spouses.includes(parentId))
    );
    if (alreadyExplicit) continue;
    const familyId = `inferred:${[...parents].sort().join(",")}`;
    const family = ensure(familyId);
    for (const parentId of parents) addUnique(family.spouses, parentId);
    addUnique(family.children, child.id);
  }
  for (const person of data) {
    for (const spouseId of person.rels.spouses) {
      if (!byId.has(spouseId)) continue;
      const alreadyExplicit = [...familyMap.values()].some(family =>
        family.spouses.includes(person.id) && family.spouses.includes(spouseId)
      );
      if (alreadyExplicit) continue;
      const familyId = `partner:${[person.id, spouseId].sort().join(",")}`;
      const family = ensure(familyId);
      addUnique(family.spouses, person.id);
      addUnique(family.spouses, spouseId);
    }
  }

  const individuals = data.map(person => ({
    id: person.id,
    name: String(person.data.label || person.data.name || person.id).replace(/\//g, "").trim() || person.id,
    birth: String(person.data.birthday || ""),
    gender: person.data.gender,
    rank: null,
  }));
  const families = [...familyMap.values()].filter(family => family.spouses.length || family.children.length);
  return { individuals, families };
}

/**
 * Small deterministic constraint solver used by the Observable-compatible
 * ordering pass. It solves a precedence DAG while minimizing the supplied
 * median priority. This is the same constraint shape used by the notebook's
 * Logic.Solver clauses, but remains dependency-free in the PWA bundle.
 */
export function solveConstrainedOrder<T>(items: T[], priority: Map<T, number>, before: Map<T, Set<T>>): T[] {
  const pending = new Set(items);
  const result: T[] = [];
  while (pending.size) {
    const available = [...pending].filter(item => [...(before.get(item) || [])].every(previous => !pending.has(previous)));
    if (!available.length) return [...items].sort((a, b) => (priority.get(a)! - priority.get(b)!));
    available.sort((a, b) => (priority.get(a)! - priority.get(b)!) || items.indexOf(a) - items.indexOf(b));
    const next = available[0]!;
    pending.delete(next);
    result.push(next);
  }
  return result;
}

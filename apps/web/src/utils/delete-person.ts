import type { Data, GenealogyRelation } from "../types/data";
import { getInitialMainId } from "./import-layout";

const parentChildTypes = new Set(["parent-child", "parent_child", "birth", "adopted", "foster", "sealing", "step", "guardian"]);

/** Remove the person and explicit family metadata without connecting their relatives to each other. */
export function removePersonFromTree(before: Data, personId: string, mainId: string) {
  if (!before.some(person => person.id === personId)) throw new Error("This person is no longer in the family tree.");
  const byId = new Map(before.map(person => [person.id, person]));
  const remainingIds = new Set(before.filter(person => person.id !== personId).map(person => person.id));
  const cleanRelation = (relation: GenealogyRelation): GenealogyRelation | null => {
    if (!relation || !Array.isArray(relation.personIds)) return null;
    if (!relation.personIds.includes(personId)) return relation;
    const ids = relation.personIds.filter(id => remainingIds.has(id));
    if (ids.length < 2) return null;
    if (parentChildTypes.has(relation.type)) {
      const children = new Set(relation.childIds || relation.personIds.filter(id => byId.get(id)?.rels.parents.some(parent => relation.personIds.includes(parent))));
      // Without a surviving parent, siblings must remain independent people, not become partners.
      if (!ids.some(id => children.has(id)) || !ids.some(id => !children.has(id))) return null;
    }
    return { ...relation, personIds: ids,
      ...(relation.parentIds ? { parentIds: relation.parentIds.filter(id => remainingIds.has(id)) } : {}),
      ...(relation.childIds ? { childIds: relation.childIds.filter(id => remainingIds.has(id)) } : {}),
    };
  };
  const data: Data = before.filter(person => person.id !== personId).map(person => ({
    ...person,
    rels: {
      parents: person.rels.parents.filter(id => id !== personId),
      spouses: person.rels.spouses.filter(id => id !== personId),
      children: person.rels.children.filter(id => id !== personId),
    },
    data: { ...person.data,
      ...(Array.isArray(person.data.relationships) ? { relationships: person.data.relationships.filter((relation: unknown) =>
        !relation || typeof relation !== "object" || (relation as { personId?: unknown }).personId !== personId) } : {}),
      ...(Array.isArray(person.data.relations) ? { relations: person.data.relations.map(cleanRelation).filter((relation: GenealogyRelation | null): relation is GenealogyRelation => Boolean(relation)) } : {}),
    },
  }));
  return { data, mainId: remainingIds.has(mainId) ? mainId : getInitialMainId(data) };
}

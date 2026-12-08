import type { Data } from "../types/data";

/** Stable key for deciding whether an edit changed layout-affecting graph structure. */
export function getTopologySignature(data: Data): string {
  return JSON.stringify(data.map((person) => [
    person.id,
    [...person.rels.parents].sort(),
    [...person.rels.spouses].sort(),
    [...person.rels.children].sort(),
    (Array.isArray(person.data.relations) ? person.data.relations : []).map((relation: Record<string, any>) => JSON.stringify([
      relation.type, relation.subtype || '', relation.familyId || '',
      [...(relation.personIds || [])].sort(), [...(relation.parentIds || [])].sort(), [...(relation.childIds || [])].sort(),
      // Only status event types affect paths. Dates, places, source notes and
      // other relationship metadata can be saved without moving the graph.
      (Array.isArray(relation.events) ? relation.events : []).map((event: Record<string, unknown>) => event?.type)
        .filter((type: unknown) => ['MARR', 'DIV', 'ANUL'].includes(String(type))).sort(),
    ])).sort(),
  ]).sort(([leftId], [rightId]) => String(leftId).localeCompare(String(rightId))));
}

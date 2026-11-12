import type { Data } from "../types/data";

/** Stable key for deciding whether an edit changed layout-affecting graph structure. */
export function getTopologySignature(data: Data): string {
  return JSON.stringify(data.map((person) => [
    person.id,
    [...person.rels.parents].sort(),
    [...person.rels.spouses].sort(),
    [...person.rels.children].sort(),
  ]).sort(([leftId], [rightId]) => String(leftId).localeCompare(String(rightId))));
}

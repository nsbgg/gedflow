import type { Data } from "../types/data";

export type ImportLayoutLimits = { people: number; partners: number; connections: number };
export type ImportLayoutStats = { people: number; maxPartners: number; maxConnections: number };

export function getImportLayoutStats(data: Data): ImportLayoutStats {
  return {
    people: data.length,
    maxPartners: Math.max(0, ...data.map(person => person.rels.spouses?.length || 0)),
    maxConnections: Math.max(0, ...data.map(person => (person.rels.parents?.length || 0) + (person.rels.spouses?.length || 0) + (person.rels.children?.length || 0))),
  };
}

export function exceedsImportLayoutLimits(stats: ImportLayoutStats, limits: ImportLayoutLimits) {
  return stats.people > limits.people || stats.maxPartners > limits.partners || stats.maxConnections > limits.connections;
}

export function getInitialMainId(data: Data) {
  const peopleWithParents = new Set(data.flatMap(person => person.rels.parents || []));
  return data.find(person => !peopleWithParents.has(person.id))?.id || data[0]?.id || "";
}

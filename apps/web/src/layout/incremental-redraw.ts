import type { Data } from "../types/data";
import { toObservableFamilyModel } from "./observable-family";

export type LayoutSnapshot = {
  data?: Array<{ data: { id: string }; x: number; y: number }>;
  graph_links?: Array<{ id: string; d: number[][]; person_ids?: string[] }>;
  observable_layout?: {
    nodes?: Array<{ id: string; x: number; y: number }>;
    paths?: Array<{ family?: string; kind?: string; child?: string; d?: string; person_ids?: string[] }>;
  };
};

const snapshotNodes = (snapshot: LayoutSnapshot | null) => snapshot?.data
  ? snapshot.data.map(node => ({ id: node.data.id, x: node.x, y: node.y }))
  : snapshot?.observable_layout?.nodes || [];

const snapshotPaths = (snapshot: LayoutSnapshot | null) => snapshot?.graph_links
  ? snapshot.graph_links.map(link => ({ ...link, d: JSON.stringify(link.d) }))
  : snapshot?.observable_layout?.paths || [];

export type RedrawScope = {
  tier: "none" | "family" | "neighbors" | "full";
  personIds: Set<string>;
  changedPersonCount: number;
};

const relationEdges = (data: Data) => {
  const edges = new Set<string>();
  for (const person of data) {
    for (const [kind, ids] of [["parent", person.rels.parents], ["spouse", person.rels.spouses], ["child", person.rels.children]] as const) {
      for (const relatedId of ids) edges.add(JSON.stringify([kind, person.id, relatedId]));
    }
  }
  return edges;
};

function pathKey(path: { id?: string; family?: string; kind?: string; child?: string; person_ids?: string[] }) {
  return path.id ?? `${path.family || ""}:${path.kind || ""}:${path.child || [...(path.person_ids || [])].sort().join(",")}`;
}

/**
 * Finds the smallest family-neighbour redraw tier that contains every person
 * whose position or connected path changed in a completed global layout.
 */
export function determineRedrawScope(before: Data, after: Data, previous: LayoutSnapshot | null, next: LayoutSnapshot): RedrawScope {
  const beforeEdges = relationEdges(before);
  const afterEdges = relationEdges(after);
  const changedEdges = [...beforeEdges].filter(edge => !afterEdges.has(edge)).concat([...afterEdges].filter(edge => !beforeEdges.has(edge)));
  const needed = new Set<string>();
  for (const edge of changedEdges) {
    const [, personId, relatedId] = JSON.parse(edge) as [string, string, string];
    needed.add(personId);
    needed.add(relatedId);
  }

  const beforeNodes = new Map(snapshotNodes(previous).map(node => [node.id, node]));
  const afterNodes = new Map(snapshotNodes(next).map(node => [node.id, node]));
  for (const [id, node] of afterNodes) {
    const old = beforeNodes.get(id);
    if (!old || Math.abs(old.x - node.x) > 0.01 || Math.abs(old.y - node.y) > 0.01) needed.add(id);
  }
  for (const id of beforeNodes.keys()) if (!afterNodes.has(id)) needed.add(id);

  const beforePaths = new Map(snapshotPaths(previous).map(path => [pathKey(path), path]));
  const afterPaths = new Map(snapshotPaths(next).map(path => [pathKey(path), path]));
  for (const [key, path] of afterPaths) {
    const old = beforePaths.get(key);
    if (!old || old.d !== path.d) for (const id of path.person_ids || []) needed.add(id);
  }
  for (const [key, path] of beforePaths) {
    if (!afterPaths.has(key)) for (const id of path.person_ids || []) needed.add(id);
  }

  if (!needed.size) return { tier: "none", personIds: needed, changedPersonCount: 0 };

  const families = [
    ...toObservableFamilyModel(before).families,
    ...toObservableFamilyModel(after).families,
  ].map(family => new Set([...family.spouses, ...family.children]));
  let scope = new Set<string>();
  let frontier = new Set(changedEdges.flatMap(edge => JSON.parse(edge).slice(1) as string[]));
  if (!frontier.size) frontier = new Set(needed);
  const tiers: RedrawScope["tier"][] = ["family", "neighbors", "neighbors"];

  for (let depth = 0; depth < tiers.length; depth++) {
    const nextFrontier = new Set<string>();
    for (const family of families) {
      if (![...family].some(id => frontier.has(id))) continue;
      for (const id of family) if (!scope.has(id)) {
        scope.add(id);
        nextFrontier.add(id);
      }
    }
    for (const id of frontier) scope.add(id);
    if ([...needed].every(id => scope.has(id))) {
      return { tier: tiers[depth], personIds: scope, changedPersonCount: needed.size };
    }
    frontier = nextFrontier;
  }

  return { tier: "full", personIds: new Set(after.map(person => person.id)), changedPersonCount: needed.size };
}

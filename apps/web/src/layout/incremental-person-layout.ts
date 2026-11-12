import type { Data } from "../types/data";
import type { LayoutTreeDto } from "./layout-protocol";
import { calculateIncrementalRelationLayout } from "./incremental-relation-layout";
// @ts-ignore - shared production geometry checker is ESM JavaScript.
import { findCardPathCollisions } from "./family-graph-engine/route-optimization.mjs";

/** Append one person to a complete all-people layout, preserving existing cards and routes. */
export function calculateIncrementalPersonLayout(before: Data, after: Data, previous: LayoutTreeDto):
  { tree: LayoutTreeDto; tier: "person" } | null {
  if (!previous.show_all_people || previous.is_horizontal || !before.length || after.length !== before.length + 1) return null;
  const beforeById = new Map(before.map(person => [person.id, person]));
  const nodesById = new Map(previous.nodes.map(node => [node.personId, node]));
  if (nodesById.size !== before.length || before.some(person => !nodesById.has(person.id))) return null;
  const added = after.filter(person => !beforeById.has(person.id));
  if (added.length !== 1 || after.some(person => person.id !== added[0].id && !beforeById.has(person.id))) return null;
  const person = added[0];
  const kinds = ["parents", "spouses", "children"] as const;
  for (const current of after) {
    const old = beforeById.get(current.id);
    if (old && kinds.some(kind => JSON.stringify([...old.rels[kind]].sort()) !==
      JSON.stringify(current.rels[kind].filter(id => id !== person.id).sort()))) return null;
  }
  const relatedIds = [...new Set(kinds.flatMap(kind => person.rels[kind]))];
  if (relatedIds.length > 1 || relatedIds.some(id => !nodesById.has(id))) return null;
  const anchor = nodesById.get(relatedIds[0]);
  const maxX = previous.links.reduce((max, link) => link.d.reduce((right, point) => Math.max(right, point[0]), max),
    Math.max(...previous.nodes.map(node => node.x)));
  const depth = anchor ? anchor.depth + (person.rels.parents.length ? 1 : person.rels.children.length ? -1 : 0) : 0;
  const y = anchor ? anchor.y + (person.rels.parents.length ? 100 : person.rels.children.length ? -100 : 0) : Math.max(27, previous.nodes[0].y);
  if (anchor && y < 27) return null;
  const xs = anchor ? [anchor.x, ...[1, -1, 2, -2, 3, -3].map(step => anchor.x + step * 212), maxX + 212] : [maxX + 212];
  const deadline = performance.now() + 750;
  for (const x of xs) {
    if (x < 82 || performance.now() >= deadline) continue;
    if (previous.nodes.some(node => Math.abs(node.x - x) < 184 && Math.abs(node.y - y) < 74)) continue;
    const node = { personId: person.id, x, y, depth };
    const oldRoutes = previous.links.map(link => ({ points: link.d, person_ids: link.person_ids }));
    if (findCardPathCollisions(oldRoutes, [{ id: person.id, x, y }], 164, 54).length) continue;
    const seeded: LayoutTreeDto = { ...previous, nodes: [...previous.nodes, node], dim: { ...previous.dim,
      width: Math.max(previous.dim.width, x + 100), height: Math.max(previous.dim.height, y + 54) } };
    if (!anchor) return { tree: seeded, tier: "person" };
    const unconnected = { ...person, rels: { parents: [], spouses: [], children: [] },
      data: { ...person.data, relations: [], relationships: [] } };
    const routed = calculateIncrementalRelationLayout([...before, unconnected], after, seeded,
      Math.min(150, Math.max(1, deadline - performance.now())));
    if (routed && routed.tree.nodes.every(current => !nodesById.has(current.personId) ||
      (current.x === nodesById.get(current.personId)!.x && current.y === nodesById.get(current.personId)!.y))) {
      return { tree: routed.tree, tier: "person" };
    }
  }
  return null;
}

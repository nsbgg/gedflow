import type { Data } from '../types/data';
import type { LayoutTreeDto } from './layout-protocol';
import { toObservableFamilyModel, type ObservableFamily } from './observable-family';
// @ts-ignore - the production route checker is plain ESM JavaScript.
import { avoidCardsOnPaths, countPathCrossings, findCardPathCollisions, findFamilyPathJunctions, findPathCrossings, optimizePartnerPaths } from './family-graph-engine/route-optimization.mjs';

type Node = LayoutTreeDto['nodes'][number];
type Link = LayoutTreeDto['links'][number];
type Point = [number, number];
type Route = { family: string; kind: string; child?: string; status?: string; person_ids: string[]; points: Point[]; id?: string; old?: Link };
const BOX_W = 164, BOX_H = 54;
const ROUTE_BUDGET_MS = 750;

const familyKey = (family: ObservableFamily) => JSON.stringify([
  [...family.spouses].sort(), [...family.children].sort(), family.status,
]);
const linkFamily = (link: Link) => {
  const marker = `:${link.kind}:`;
  const index = link.id.lastIndexOf(marker);
  return index < 0 ? '' : link.id.slice(0, index);
};
const routeLength = (routes: Route[]) => routes.reduce((sum, route) => sum + route.points.slice(1)
  .reduce((length, point, index) => length + Math.abs(point[0] - route.points[index][0])
    + Math.abs(point[1] - route.points[index][1]), 0), 0);
const corners = (routes: Route[]) => routes.reduce((total, route) => total + route.points.slice(1, -1)
  .filter((point, index) => {
    const before = route.points[index], after = route.points[index + 2];
    return (before[0] !== point[0] || point[0] !== after[0]) &&
      (before[1] !== point[1] || point[1] !== after[1]);
  }).length, 0);

function removeRedundantPoints(points: Point[]): Point[] {
  const result: Point[] = [];
  for (const point of points) {
    if (result.length && result.at(-1)![0] === point[0] && result.at(-1)![1] === point[1]) continue;
    result.push(point);
    while (result.length >= 3) {
      const [a, b, c] = result.slice(-3);
      const horizontal = a[1] === b[1] && b[1] === c[1] && b[0] >= Math.min(a[0], c[0]) && b[0] <= Math.max(a[0], c[0]);
      const vertical = a[0] === b[0] && b[0] === c[0] && b[1] >= Math.min(a[1], c[1]) && b[1] <= Math.max(a[1], c[1]);
      if (!horizontal && !vertical) break;
      result.splice(result.length - 2, 1);
    }
  }
  return result;
}

function partnerGroups(families: ObservableFamily[], ids: string[]) {
  const parent = new Map(ids.map(id => [id, id]));
  const find = (id: string): string => {
    const next = parent.get(id)!;
    if (next === id) return id;
    const root = find(next);
    parent.set(id, root);
    return root;
  };
  for (const family of families) for (const spouse of family.spouses.slice(1)) {
    if (parent.has(family.spouses[0]) && parent.has(spouse)) parent.set(find(spouse), find(family.spouses[0]));
  }
  const groups = new Map<string, string[]>();
  for (const id of ids) {
    const root = find(id);
    groups.set(root, [...(groups.get(root) || []), id]);
  }
  return [...groups.values()];
}

function shortestKinshipPath(families: ObservableFamily[], start: string, end: string) {
  const neighbors = new Map<string, Set<string>>();
  for (const family of families) {
    const members = [...family.spouses, ...family.children];
    for (const id of members) {
      if (!neighbors.has(id)) neighbors.set(id, new Set());
      for (const other of members) if (id !== other) neighbors.get(id)!.add(other);
    }
  }
  const queue = [start], previous = new Map<string, string | null>([[start, null]]);
  for (let index = 0; index < queue.length; index++) {
    const id = queue[index];
    if (id === end) break;
    for (const next of neighbors.get(id) || []) if (!previous.has(next)) {
      previous.set(next, id);
      queue.push(next);
    }
  }
  if (!previous.has(end)) return [];
  const path: string[] = [];
  for (let id: string | null = end; id; id = previous.get(id) || null) path.push(id);
  return path.reverse();
}

/** Keep old card coordinates and untouched family paths. Only relations added,
 * removed or connected to a moved family block are rebuilt. */
export function calculateIncrementalRelationLayout(before: Data, after: Data, previous: LayoutTreeDto,
  budgetMs = ROUTE_BUDGET_MS, refineFamilies = false):
  { tree: LayoutTreeDto; tier: 'route' | 'family' | 'kinship' } | null {
  const previousIds = new Set(previous.nodes.map(node => node.personId));
  if (previousIds.size !== after.length || after.some(person => !previousIds.has(person.id))) return null;
  const oldFamilies = toObservableFamilyModel(before).families;
  const newFamilies = toObservableFamilyModel(after).families;
  const oldById = new Map(oldFamilies.map(family => [family.id, family]));
  const newById = new Map(newFamilies.map(family => [family.id, family]));
  const changed = new Set([...oldById.keys(), ...newById.keys()].filter(id =>
    !oldById.has(id) || !newById.has(id) || familyKey(oldById.get(id)!) !== familyKey(newById.get(id)!)));
  if (!changed.size) return null;
  const oldRoutes: Route[] = previous.links.map(link => ({
    family: linkFamily(link), kind: link.kind || '', child: link.kind === 'child' && typeof link.target === 'string' ? link.target : undefined,
    status: link.status, person_ids: link.person_ids || [], points: (link.d as Point[]).map(point => [...point] as Point), id: link.id, old: link,
  }));
  // A bus has zero width when the only child is directly below its parent.
  // Point simplification represents that valid junction with a single point.
  if (oldRoutes.some(route => !route.family ||
    (route.points.length < 2 && !(route.kind === 'bus' && route.points.length === 1)))) return null;
  const baseline = countPathCrossings(oldRoutes);
  // An unrelated, pre-existing collision must not block an otherwise safe edit.
  // Match the exact old link, segment and card position, rather than allowing a
  // collision count that could hide a new collision elsewhere.
  type CardCollision = { path: Route; index: number; node: { id: string; x: number; y: number } };
  const collisionKey = ({ path, index, node }: CardCollision) => JSON.stringify([
    path.old?.id, path.points[index], path.points[index + 1], node.id, node.x, node.y,
  ]);
  const baselineCollisions = new Set((findCardPathCollisions(oldRoutes,
    previous.nodes.map(node => ({ id: node.personId, x: node.x, y: node.y })), BOX_W, BOX_H) as CardCollision[])
    .map(collisionKey));
  const hasNewCollisions = (routes: Route[], nodes: { id: string; x: number; y: number }[]) =>
    (findCardPathCollisions(routes, nodes, BOX_W, BOX_H) as CardCollision[])
      .some(hit => !hit.path.old || !baselineCollisions.has(collisionKey(hit)));
  const changedPeople = new Set<string>();
  for (const id of changed) for (const personId of [...(oldById.get(id)?.spouses || []), ...(oldById.get(id)?.children || []),
    ...(newById.get(id)?.spouses || []), ...(newById.get(id)?.children || [])]) changedPeople.add(personId);
  const groups = partnerGroups(oldFamilies, [...previousIds]);
  const deadline = performance.now() + budgetMs;

  const attempt = (movedIds: string[], dx: number, tier: 'route' | 'family' | 'kinship',
    shape: 'middle' | 'top' | 'outer' = 'middle') => {
    const moved = new Set(movedIds);
    const nodes: Node[] = previous.nodes.map(node => moved.has(node.personId) ? { ...node, x: node.x + dx } : node);
    if (nodes.some(node => node.x < 0)) return null;
    for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++)
      if (Math.abs(nodes[i].x - nodes[j].x) < BOX_W - .001 && Math.abs(nodes[i].y - nodes[j].y) < BOX_H - .001) return null;
    const byId = new Map(nodes.map(node => [node.personId, node]));
    let outerRight = 0, outerBottom = 0;
    for (const node of nodes) {
      outerRight = Math.max(outerRight, node.x + BOX_W / 2 + 24);
      outerBottom = Math.max(outerBottom, node.y + BOX_H / 2 + 24);
    }
    const affected = new Set(changed);
    if (moved.size) for (const family of newFamilies) if ([...family.spouses, ...family.children].some(id => moved.has(id))) affected.add(family.id);
    if (moved.size) for (const family of oldFamilies) if ([...family.spouses, ...family.children].some(id => moved.has(id))) affected.add(family.id);
    const routes: Route[] = oldRoutes.filter(route => !affected.has(route.family))
      .map(route => ({ ...route, points: route.points.map(point => [...point] as Point) }));
    for (const family of newFamilies) {
      if (!affected.has(family.id)) continue;
      const parents = family.spouses.map(id => byId.get(id)).filter((node): node is Node => Boolean(node)).sort((a, b) => a.x - b.x);
      const children = family.children.map(id => byId.get(id)).filter((node): node is Node => Boolean(node));
      if (!parents.length || parents.length > 2 || parents.length !== family.spouses.length || children.length !== family.children.length) return null;
      const members = [...family.spouses, ...family.children];
      let unionX = parents.reduce((sum, node) => sum + node.x, 0) / parents.length;
      let unionY = parents[0].y + BOX_H / 2;
      if (parents.length === 2) {
        const [left, right] = parents;
        const start: Point = [left.x + BOX_W / 2, left.y];
        const end: Point = [right.x - BOX_W / 2, right.y];
        if (shape !== 'outer' && left.depth === right.depth && Math.abs(left.y - right.y) < .001 && end[0] > start[0]) {
          routes.push({ family: family.id, kind: 'partner', status: family.status, person_ids: members, points: [start, end] });
          unionY = left.y;
        } else {
          if (children.length) return null;
          if (shape === 'middle' && end[0] <= start[0]) return null;
          const top = Math.min(left.y, right.y) - BOX_H / 2 - 24;
          routes.push({ family: family.id, kind: 'partner', status: family.status, person_ids: members,
            points: shape === 'outer'
              ? [[start[0], left.y], [start[0] + 12, left.y], [start[0] + 12, top],
                [outerRight, top], [outerRight, outerBottom], [end[0] - 12, outerBottom],
                [end[0] - 12, right.y], [end[0], right.y]]
              : shape === 'middle'
                ? [[start[0], left.y], [(start[0] + end[0]) / 2, left.y],
                  [(start[0] + end[0]) / 2, right.y], [end[0], right.y]]
                : [[start[0], left.y], [start[0] + 12, left.y], [start[0] + 12, top],
                  [end[0] - 12, top], [end[0] - 12, right.y], [end[0], right.y]] });
        }
      }
      if (!children.length) continue;
      if (parents.some(parent => parent.depth !== parents[0].depth)) return null;
      const childTop = Math.min(...children.map(child => child.y - BOX_H / 2));
      const parentBottom = Math.max(...parents.map(parent => parent.y + BOX_H / 2));
      if (childTop - parentBottom < 16 || children.some(child => child.depth <= parents[0].depth)) return null;
      const busY = parentBottom + (childTop - parentBottom) / 2;
      const xs = children.map(child => child.x);
      routes.push({ family: family.id, kind: 'descent', status: family.status, person_ids: members, points: [[unionX, unionY], [unionX, busY]] });
      routes.push({ family: family.id, kind: 'bus', status: family.status, person_ids: members,
        points: [[Math.min(unionX, ...xs), busY], [Math.max(unionX, ...xs), busY]] });
      for (const child of children) routes.push({ family: family.id, kind: 'child', child: child.personId,
        status: family.status, person_ids: [...family.spouses, child.personId], points: [[child.x, busY], [child.x, child.y - BOX_H / 2]] });
    }
    const cardNodes = nodes.map(node => ({ id: node.personId, x: node.x, y: node.y }));
    avoidCardsOnPaths(routes, cardNodes, BOX_W, BOX_H);
    if (performance.now() < deadline) optimizePartnerPaths(routes, cardNodes, BOX_W, BOX_H);
    for (const route of routes) if (!route.old) route.points = removeRedundantPoints(route.points);
    // Remove an interior detour only when the shortcut preserves card clearance
    // and does not increase crossings. The two side-facing endpoint leads stay.
    for (const route of routes) {
      if (route.old || route.kind !== 'partner' || performance.now() >= deadline) continue;
      for (let i = 1; i < route.points.length - 3 && performance.now() < deadline; i++) {
        let shortened = false;
        for (let j = route.points.length - 2; j >= i + 2; j--) {
          const a = route.points[i], b = route.points[j];
          if (a[0] !== b[0] && a[1] !== b[1]) continue;
          const original = route.points;
          const crossingCount = countPathCrossings(routes);
          route.points = removeRedundantPoints([...original.slice(0, i + 1), ...original.slice(j)]);
          if (!hasNewCollisions(routes, cardNodes) &&
            countPathCrossings(routes) <= crossingCount && routeLength([route]) < routeLength([{ ...route, points: original }])) {
            shortened = true;
            break;
          }
          route.points = original;
        }
        if (shortened) i = 0;
      }
    }
    if (hasNewCollisions(routes, cardNodes) ||
      routes.some(route => route.points.some(point => point[0] < 0 || point[1] < 0))) return null;
    const crossingCount = countPathCrossings(routes);
    const links: Link[] = routes.map((route, index) => route.old
      ? { ...route.old, d: route.points, emptyPath: route.points }
      : ({
      id: `${route.family}:${route.kind}:${route.child || index}`,
      d: route.points, emptyPath: route.points, curve: false,
      depth: byId.get(route.child || route.person_ids[0])?.depth || 0,
      is_ancestry: false, source: route.person_ids[0], target: route.child || route.person_ids.at(-1),
      spouse: route.kind === 'partner', status: route.status as Link['status'],
      person_ids: route.person_ids, kind: route.kind,
    } as Link));
    let width = previous.dim.width;
    for (const node of nodes) width = Math.max(width, node.x + BOX_W / 2 + 40);
    for (const route of routes) for (const point of route.points) width = Math.max(width, point[0] + 40);
    const crossings = findPathCrossings(routes) as Point[];
    const junctions = findFamilyPathJunctions(routes) as Point[];
    return { tree: { ...previous, nodes, links, dim: { ...previous.dim, width },
      debug_crossings: crossings, debug_family_junctions: junctions },
      tier, crossings: crossingCount, bends: corners(routes.filter(route => !route.old)),
      length: routeLength(routes), movement: moved.size * Math.abs(dx) };
  };

  const better = (a: NonNullable<ReturnType<typeof attempt>>, b: NonNullable<ReturnType<typeof attempt>>) =>
    a.crossings < b.crossings || (a.crossings === b.crossings &&
      (a.bends < b.bends || (a.bends === b.bends && a.length + a.movement * (refineFamilies ? .25 : 1)
        < b.length + b.movement * (refineFamilies ? .25 : 1))));
  const direct = attempt([], 0, 'route');
  if (!refineFamilies && direct && direct.crossings <= baseline && direct.bends === 0)
    return { tree: direct.tree, tier: direct.tier };
  const top = performance.now() < deadline ? attempt([], 0, 'route', 'top') : null;
  const around = performance.now() < deadline ? attempt([], 0, 'route', 'outer') : null;
  const fixed = [direct, top, around].filter((result): result is NonNullable<typeof direct> => Boolean(result))
    .reduce<NonNullable<typeof direct> | null>((best, result) => !best || better(result, best) ? result : best, null);
  if (refineFamilies && fixed) {
    // Search only the old partner blocks touched by this edit. Rebuild all
    // incident family routes for each candidate; unrelated cards stay fixed.
    // Keep a safe baseline, including when the short search runs out of time.
    let best = fixed;
    const refinementDeadline = Math.min(deadline, performance.now() + 120);
    const blocks = groups.filter(block => block.some(id => changedPeople.has(id)));
    for (const block of blocks) {
      for (const dx of [-106, 106, -212, 212, -424, 424]) {
        if (performance.now() >= refinementDeadline) break;
        const trial = attempt(block, dx, 'family');
        if (trial && better(trial, best)) best = trial;
      }
      if (performance.now() >= refinementDeadline) break;
    }
    return { tree: best.tree, tier: best.tier };
  }
  if (fixed && fixed.crossings <= baseline) return { tree: fixed.tree, tier: fixed.tier };
  if (performance.now() >= deadline && fixed) return { tree: fixed.tree, tier: fixed.tier };
  const step = 212;
  const tryBlocks = (candidates: string[][], tier: 'family' | 'kinship') => {
    let best: ReturnType<typeof attempt> = null;
    const seen = new Set<string>();
    for (const block of candidates) {
      if (performance.now() >= deadline) break;
      const key = block.slice().sort().join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      for (const dx of [-step / 2, step / 2, -step, step, -2 * step, 2 * step]) {
        if (performance.now() >= deadline) break;
        const trial = attempt(block, dx, tier);
        if (trial && trial.crossings <= baseline && (!best || better(trial, best))) best = trial;
      }
    }
    return best;
  };
  const localBlocks = groups.filter(block => block.some(id => changedPeople.has(id)));
  const familyResult = tryBlocks(localBlocks, 'family');
  if (familyResult) return { tree: familyResult.tree, tier: 'family' };
  const endpoints = [...changedPeople];
  if (endpoints.length < 2) return fixed ? { tree: fixed.tree, tier: fixed.tier } : null;
  const kinship = new Set(shortestKinshipPath(oldFamilies, endpoints[0], endpoints[1]));
  const pathBlocks = groups.filter(block => block.some(id => kinship.has(id)));
  const kinshipResult = tryBlocks(pathBlocks, 'kinship');
  return kinshipResult ? { tree: kinshipResult.tree, tier: 'kinship' }
    : fixed ? { tree: fixed.tree, tier: fixed.tier } : null;
}

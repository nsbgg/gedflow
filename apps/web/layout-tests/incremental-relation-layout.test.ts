import { describe, expect, test } from 'bun:test';
import { calculateIncrementalRelationLayout } from '../src/layout/incremental-relation-layout';
import { findCardPathCollisions } from '../src/layout/family-graph-engine/route-optimization.mjs';
import type { Data } from '../src/types/data';
import type { LayoutTreeDto } from '../src/layout/layout-protocol';
import { readFileSync } from 'node:fs';
import { parseGedcom } from '../src/utils/gedcom';
import calculateTree from '../src/layout/calculate-tree';
import { serializeLayoutTree } from '../src/layout/layout-protocol';

const person = (id: string, rels: { parents?: string[]; spouses?: string[]; children?: string[] } = {}) => ({
  id, data: { gender: 'U' as const, label: id },
  rels: { parents: rels.parents || [], spouses: rels.spouses || [], children: rels.children || [] },
});
const node = (personId: string, x: number, y: number, depth: number) => ({ personId, x, y, depth });
const tree = (nodes: LayoutTreeDto['nodes'], links: LayoutTreeDto['links'] = []): LayoutTreeDto => ({
  nodes, links, dim: { width: 900, height: 500, x_off: 0, y_off: 0 },
  main_id: nodes[0].personId, is_horizontal: false, show_all_people: true,
  debug_crossings: [], debug_family_junctions: [],
});
const relation = (id: string, a: string, b: string, points: [number, number][]): LayoutTreeDto['links'][number] => ({
  id: `${id}:partner:0`, d: points, emptyPath: points, curve: false, depth: 0,
  is_ancestry: false, source: a, target: b, spouse: true, status: 'partnership',
  person_ids: [a, b], kind: 'partner',
});

describe('incremental relationship layout', () => {
  test('draws a new partner connection without moving a card', () => {
    const before: Data = [person('a'), person('b')];
    const after: Data = [person('a', { spouses: ['b'] }), person('b', { spouses: ['a'] })];
    const previous = tree([node('a', 200, 100, 0), node('b', 412, 100, 0)]);
    const result = calculateIncrementalRelationLayout(before, after, previous);
    expect(result?.tier).toBe('route');
    expect(result?.tree.nodes).toEqual(previous.nodes);
    expect(result?.tree.links).toHaveLength(1);
    expect(result?.tree.links[0].d).toEqual([[282, 100], [330, 100]]);
    expect(result?.tree.debug_crossings).toEqual([]);
  });

  test('removes only the deleted partner route and retains the other family path', () => {
    const before: Data = [person('a', { spouses: ['b'] }), person('b', { spouses: ['a'] }),
      person('c', { spouses: ['d'] }), person('d', { spouses: ['c'] })];
    const after: Data = [person('a'), person('b'), before[2], before[3]];
    const keep = relation('partner:c,d', 'c', 'd', [[282, 250], [330, 250]]);
    const previous = tree([node('a', 200, 100, 0), node('b', 412, 100, 0),
      node('c', 200, 250, 1), node('d', 412, 250, 1)],
    [relation('partner:a,b', 'a', 'b', [[282, 100], [330, 100]]), keep]);
    const result = calculateIncrementalRelationLayout(before, after, previous);
    expect(result?.tier).toBe('route');
    expect(result?.tree.nodes).toEqual(previous.nodes);
    expect(result?.tree.links).toEqual([keep]);
  });

  test('routes a cross-generation partner from card sides without card collisions', () => {
    const before: Data = [person('a'), person('b'), person('obstacle')];
    const after: Data = [person('a', { spouses: ['b'] }), person('b', { spouses: ['a'] }), before[2]];
    const previous = tree([node('a', 200, 100, 0), node('b', 800, 250, 1), node('obstacle', 500, 100, 0)]);
    const result = calculateIncrementalRelationLayout(before, after, previous);
    expect(result?.tier).toBe('route');
    expect(result?.tree.nodes).toEqual(previous.nodes);
    const route = result!.tree.links[0].d;
    expect(route[0][0]).toBe(282);
    expect(route.at(-1)?.[0]).toBe(718);
    expect(findCardPathCollisions(result!.tree.links.map(link => ({ points: link.d, person_ids: link.person_ids })),
      result!.tree.nodes.map(n => ({ id: n.personId, x: n.x, y: n.y })), 164, 54)).toHaveLength(0);
    expect(result?.tree.debug_crossings).toEqual([]);
  });

  test('uses only two bends for a free cross-generation connection', () => {
    const before: Data = [person('a'), person('b')];
    const after: Data = [person('a', { spouses: ['b'] }), person('b', { spouses: ['a'] })];
    const result = calculateIncrementalRelationLayout(before, after,
      tree([node('a', 200, 100, 0), node('b', 800, 250, 1)]));
    expect(result?.tier).toBe('route');
    expect(result?.tree.links[0].d).toEqual([[282, 100], [500, 100], [500, 250], [718, 250]]);
    expect(result?.tree.debug_crossings).toEqual([]);
  });

  test('keeps Simpson demo cards fixed when Bart partners with Clancy', () => {
    const before = parseGedcom(readFileSync('apps/web/public/Simpsons+Cartoon+Family+Tree.ged', 'utf8'));
    const layout = calculateTree(before, { main_id: 'Bart_Simpson', show_all_people: true,
      layout_mode: 'detailed', ancestry_depth: 30, progeny_depth: 30,
      node_separation: 212, level_separation: 150, fallback_to_fast: true });
    const previous = serializeLayoutTree(layout, layout.graph_links!, before);
    const after = before.map(p => ({ ...p, rels: { ...p.rels,
      spouses: p.id === 'Bart_Simpson' ? [...p.rels.spouses, 'Clancy_Bouvier']
        : p.id === 'Clancy_Bouvier' ? [...p.rels.spouses, 'Bart_Simpson'] : p.rels.spouses } }));
    const result = calculateIncrementalRelationLayout(before, after, previous);
    expect(result?.tier).toBe('route');
    expect(result?.tree.nodes).toEqual(previous.nodes);
    expect(result?.tree.debug_crossings).toEqual([]);
    expect(result?.tree.links.length).toBe(previous.links.length + 1);
    const newRoute = result!.tree.links.find(link => link.person_ids?.includes('Bart_Simpson')
      && link.person_ids?.includes('Clancy_Bouvier'))!.d;
    expect(newRoute.slice(1, -1).every((point, index) => {
      const a = newRoute[index], b = newRoute[index + 2];
      return a[0] !== point[0] || point[0] !== b[0] || point[0] < Math.min(a[0], b[0]) || point[0] > Math.max(a[0], b[0]);
    })).toBe(true);
  });

  test('uses a short crossing route when the time budget expires', () => {
    const before: Data = [person('a'), person('b'), person('c', { spouses: ['d'] }), person('d', { spouses: ['c'] })];
    const after: Data = [person('a', { spouses: ['b'] }), person('b', { spouses: ['a'] }), before[2], before[3]];
    const oldRoute = relation('partner:c,d', 'c', 'd',
      [[400, 20], [412, 20], [412, 160], [436, 160], [436, 200], [448, 200]]);
    const previous = tree([node('a', 200, 100, 1), node('b', 624, 100, 1),
      node('c', 318, 20, 0), node('d', 530, 200, 2)], [oldRoute]);
    const result = calculateIncrementalRelationLayout(before, after, previous, 0);
    expect(result?.tier).toBe('route');
    expect(result?.tree.nodes).toEqual(previous.nodes);
    expect(result?.tree.debug_crossings?.length).toBeGreaterThan(0);
    expect(result?.tree.links.find(link => link.person_ids?.includes('a'))?.d).toEqual([[282, 100], [542, 100]]);
  });
});

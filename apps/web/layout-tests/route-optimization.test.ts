import { describe, expect, test } from 'bun:test';
import { betterRouteScore, findConflictingPathPairs, findFamilyPathJunctions, findHorizontalOverlaps, findPathCrossings, findPathCrossingsTouching, findUnexpectedFamilyPathJunctions, optimizeBusLanes, routeScore, separateOverlappingBuses } from '../src/layout/family-graph-engine/route-optimization.mjs';

const path = (family, kind, points, extra = {}) => ({ family, kind, points,
  d: points.map((p, i) => `${i ? 'L' : 'M'}${p.join(',')}`).join(','), ...extra });
const fixture = () => ({
  nodes: [{ id: 'a', x: 0, y: 0, rank: 0 }, { id: 'b', x: 300, y: 0, rank: 0 },
    { id: 'c', x: 600, y: 200, rank: 1 }, { id: 'd', x: 900, y: 200, rank: 1 }],
  paths: [
    path('ac', 'descent', [[0, 27], [0, 60]], { person_ids: ['a', 'c'] }),
    path('ac', 'bus', [[0, 60], [600, 60]], { person_ids: ['a', 'c'] }),
    path('ac', 'child', [[600, 60], [600, 173]], { child: 'c', person_ids: ['a', 'c'] }),
    path('bd', 'descent', [[300, 27], [300, 80]], { person_ids: ['b', 'd'] }),
    path('bd', 'bus', [[300, 80], [900, 80]], { person_ids: ['b', 'd'] }),
    path('bd', 'child', [[900, 80], [900, 173]], { child: 'd', person_ids: ['b', 'd'] }),
  ],
});

describe('final family bus routing', () => {
  test('removes crossings without moving cards or losing attachment/highlight geometry', () => {
    const { paths, nodes } = fixture(), originalNodes = structuredClone(nodes);
    expect(routeScore(paths).crossings).toBe(2);
    const result = optimizeBusLanes(paths, nodes, 54, 6, 5000);
    expect(result.crossings).toBe(0);
    expect(nodes).toEqual(originalNodes);
    expect(paths).toHaveLength(6);
    for (const family of ['ac', 'bd']) {
      const bus = paths.find(p => p.family === family && p.kind === 'bus');
      const descent = paths.find(p => p.family === family && p.kind === 'descent');
      const child = paths.find(p => p.family === family && p.kind === 'child');
      expect(descent.points[0][1]).toBe(27);
      expect(child.points.at(-1)[1]).toBe(173);
      expect(descent.points.at(-1)[1]).toBe(bus.points[0][1]);
      expect(child.points[0][1]).toBe(bus.points[0][1]);
      expect(bus.highlight_paths[child.child]).toBe(`M${descent.points.at(-1).join(',')}L${child.points[0].join(',')}`);
    }
    const accepted = structuredClone(paths);
    expect(optimizeBusLanes(paths, nodes, 54, 6, 5000).accepted).toBe(0);
    expect(paths).toEqual(accepted);
  });

  test('centers a family bus in its available parent-child gap when crossings allow it', () => {
    const nodes = [{ id: 'parent', x: 0, y: 0, rank: 0 }, { id: 'child', x: 120, y: 200, rank: 1 }];
    const paths = [
      path('family', 'descent', [[0, 27], [0, 60]], { person_ids: ['parent', 'child'] }),
      path('family', 'bus', [[0, 60], [120, 60]], { person_ids: ['parent', 'child'] }),
      path('family', 'child', [[120, 60], [120, 173]], { child: 'child', person_ids: ['parent', 'child'] }),
    ];
    const bounds = { min: 0 + 54 / 2 + 20, max: 200 - 54 / 2 - 20 };
    const target = (bounds.min + bounds.max) / 2;
    const originalOffset = Math.abs(paths[1].points[0][1] - target);
    optimizeBusLanes(paths, nodes, 54, 6, 0);
    expect(Math.abs(paths[1].points[0][1] - target)).toBeLessThan(originalOffset);
  });

  test('counts corner contacts and overlaps but allows shared family channels', () => {
    const a = path('a', 'bus', [[0, 50], [100, 50]], { person_ids: ['a'] });
    const b = path('b', 'bus', [[20, 50], [120, 50]], { person_ids: ['b'] });
    expect(findPathCrossings([a, b])).toEqual([[60, 50]]);
    expect(findPathCrossings([a, { ...b, family: 'a' }])).toEqual([]);
    expect(findPathCrossings([a, path('c', 'child', [[100, 50], [100, 100]])])).toEqual([[100, 50]]);
    expect(findPathCrossings([a, path('c', 'child', [[100, 50], [150, 50]])])).toEqual([[100, 50]]);
    const sharedPersonCrossing = path('c', 'child', [[50, 0], [50, 100]], { person_ids: ['a'] });
    expect(findPathCrossings([a, sharedPersonCrossing])).toEqual([[50, 50]]);
    expect(findPathCrossings([a, { ...sharedPersonCrossing, family: 'a' }])).toEqual([]);
  });

  test('counts only contacts involving moved paths for incremental crossing deltas', () => {
    const a = path('a', 'bus', [[0, 50], [100, 50]]);
    const b = path('b', 'child', [[25, 0], [25, 100]]);
    const c = path('c', 'child', [[75, 0], [75, 100]]);
    const paths = [a, b, c];

    expect(findPathCrossingsTouching(paths, [a])).toHaveLength(2);
    expect(findPathCrossingsTouching(paths, [b])).toHaveLength(1);
    expect(findPathCrossingsTouching(paths, [a, b])).toHaveLength(2);
    expect(findPathCrossingsTouching(paths, paths)).toHaveLength(findPathCrossings(paths).length);
    expect(findPathCrossingsTouching(paths, [])).toHaveLength(0);
  });

  test('counts near-coincident path segments individually but ignores wider clearances', () => {
    const segmented = path('a', 'bus', [[0, 50], [50, 50], [100, 50]]);
    const near = path('b', 'bus', [[10, 52], [90, 52]]);
    expect(findPathCrossings([segmented, near])).toEqual([[30, 51], [70, 51]]);
    expect(findPathCrossings([segmented, path('c', 'bus', [[10, 55], [90, 55]])])).toEqual([]);
    const nearCorner = path('d', 'child', [[52, 52], [52, 100]]);
    expect(findPathCrossings([path('e', 'bus', [[0, 50], [50, 50]]), nearCorner])).toEqual([[51, 51]]);
    expect(findPathCrossings([segmented, { ...near, family: 'a' }])).toEqual([]);
  });

  test('targets near-coincident routes during conflict sweeps and excludes same-family contacts', () => {
    const nearA = path('a', 'bus', [[0, 50], [100, 50]]);
    const nearB = path('b', 'bus', [[10, 53], [90, 53]]);
    const sameFamily = { ...nearB, family: 'a' };
    expect(findConflictingPathPairs([nearA, nearB])).toEqual([[nearA, nearB]]);
    expect(findConflictingPathPairs([nearA, sameFamily])).toEqual([]);
    expect(findConflictingPathPairs([nearA, { ...nearB, points: [[10, 54.01], [90, 54.01]] }])).toEqual([]);
  });

  test('counts every crossing location per relation pair and marks internal relation junctions separately', () => {
    const horizontal = path('a', 'bus', [[0, 50], [100, 50], [200, 50]]);
    const vertical = path('b', 'child', [[50, 0], [50, 100], [150, 100], [150, 0]]);
    expect(findPathCrossings([horizontal, vertical])).toEqual([[50, 50], [150, 50]]);

    const left = path('a', 'bus', [[0, 50], [50, 50]]);
    const stem = path('b', 'child', [[50, 0], [50, 50]]);
    const right = path('c', 'child', [[50, 50], [100, 50]]);
    expect(findPathCrossings([left, stem, right])).toEqual([[50, 50], [50, 50], [50, 50]]);

    const familyA = path('same-family', 'descent', [[0, 0], [0, 50]]);
    const familyB = path('same-family', 'bus', [[0, 50], [100, 50]]);
    expect(findPathCrossings([familyA, familyB])).toEqual([]);
    expect(findFamilyPathJunctions([familyA, familyB])).toEqual([[0, 50]]);
  });

  test('scores avoidable same-family contacts but keeps intended family anchors', () => {
    const bus = path('family', 'bus', [[0, 50], [100, 50]]);
    const descent = path('family', 'descent', [[25, 0], [25, 50]]);
    const child = path('family', 'child', [[75, 50], [75, 100]]);
    const accidental = path('family', 'child', [[10, 30], [40, 30]]);
    expect(findFamilyPathJunctions([bus, descent, child])).toHaveLength(2);
    expect(findUnexpectedFamilyPathJunctions([bus, descent, child])).toHaveLength(0);
    expect(findUnexpectedFamilyPathJunctions([bus, descent, child, accidental])).toHaveLength(1);
    expect(routeScore([bus, descent, child, accidental]).familyJunctions).toBe(1);
  });

  test('detects coincident horizontal runs independently from crossings', () => {
    const a = path('a', 'bus', [[0, 50], [100, 50]], { person_ids: ['a'] });
    const b = path('b', 'bus', [[20, 50], [120, 50]], { person_ids: ['b'] });
    expect(findHorizontalOverlaps([a, b]).map(({ start, end, length }) => ({ start, end, length })))
      .toEqual([{ start: 20, end: 100, length: 80 }]);
    expect(findHorizontalOverlaps([a, { ...b, family: 'a' }])).toHaveLength(1);
  });

  test('separates coincident family buses and keeps every stem attached', () => {
    const { paths, nodes } = fixture();
    for (const route of paths.filter(p => p.family === 'bd')) {
      if (route.kind === 'bus') for (const point of route.points) point[1] = 60;
      if (route.kind === 'descent') route.points.at(-1)[1] = 60;
      if (route.kind === 'child') route.points[0][1] = 60;
    }
    const originalNodes = structuredClone(nodes);
    expect(findHorizontalOverlaps(paths)).toHaveLength(1);
    expect(separateOverlappingBuses(paths, nodes, 54).overlaps).toBe(0);
    expect(nodes).toEqual(originalNodes);
    for (const family of ['ac', 'bd']) {
      const bus = paths.find(p => p.family === family && p.kind === 'bus');
      const descent = paths.find(p => p.family === family && p.kind === 'descent');
      const child = paths.find(p => p.family === family && p.kind === 'child');
      expect(descent.points.at(-1)[1]).toBe(bus.points[0][1]);
      expect(child.points[0][1]).toBe(bus.points[0][1]);
      expect(bus.d).toBe(`M${bus.points[0].join(',')}L${bus.points[1].join(',')}`);
    }
  });

  test('never trades a crossing for shorter lines', () => {
    expect(betterRouteScore({ crossings: 2, length: 1 }, { crossings: 1, length: 1e12 })).toBe(false);
    expect(betterRouteScore({ crossings: 1, length: 100 }, { crossings: 1, length: 101 })).toBe(true);
    expect(betterRouteScore({ crossings: 0, verticalOffset: 4 }, { crossings: 0, verticalOffset: 12 })).toBe(true);
    expect(betterRouteScore({ crossings: 1, verticalOffset: 0 }, { crossings: 0, verticalOffset: 12 })).toBe(false);
  });

  test('centers family blocks independently instead of trading one family against another', () => {
    expect(betterRouteScore({ crossings: 0, verticalOffsets: { a: 4, b: 12 } },
      { crossings: 0, verticalOffsets: { a: 8, b: 12 } })).toBe(true);
    expect(betterRouteScore({ crossings: 0, verticalOffsets: { a: 2, b: 18 } },
      { crossings: 0, verticalOffsets: { a: 8, b: 12 } })).toBe(false);
    expect(betterRouteScore({ crossings: 0, length: 10, verticalOffsets: { a: 2, b: 18 } },
      { crossings: 0, length: 100, verticalOffsets: { a: 8, b: 12 } })).toBe(false);
  });

  test('leaves backward and intergenerational routes unchanged', () => {
    const { paths, nodes } = fixture();
    nodes[2].rank = 2;
    nodes[3].rank = 2;
    const before = paths.map(p => structuredClone(p.points));
    expect(optimizeBusLanes(paths, nodes, 54).accepted).toBe(0);
    expect(paths.map(p => p.points)).toEqual(before);
  });
});

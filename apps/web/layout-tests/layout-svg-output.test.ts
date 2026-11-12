import { describe, expect, test } from 'bun:test';
// @ts-ignore - the production solver is vendored plain ESM JavaScript.
import { planarFamily } from '../src/layout/family-graph-engine/planar.mjs';

const orth = (points: number[][]) => points.map((point, index) => `${index ? 'L' : 'M'}${point.join(',')}`).join('');

describe('final layout SVG output', () => {
  for (const mode of ['detailed', 'relaxed', 'fast']) {
    test(`materializes paths and child highlights after ${mode} geometry search`, () => {
      const layout = planarFamily({
        individuals: (mode === 'detailed' ? ['a', 'b', 'child', 'sibling'] : ['a', 'b', 'c', 'd', 'child', 'sibling']).map(id => ({ id, name: id, rank: null })),
        families: [
          { id: 'birth', spouses: ['a', 'b'], children: ['child', 'sibling'], status: 'married' },
          ...(mode === 'detailed' ? [] : [{ id: 'other', spouses: ['c', 'd'], children: ['child'], status: 'married' }]),
        ],
      }, 48, mode);
      const result = layout;
      expect(result).not.toBeNull();
      const serialized = JSON.parse(JSON.stringify(result));
      for (const path of serialized.paths) expect(path.d).toBe(orth(path.points));
      for (const bus of serialized.paths.filter((path: any) => path.kind === 'bus')) {
        const descent = serialized.paths.find((path: any) => path.family === bus.family && path.kind === 'descent');
        const children = serialized.paths.filter((path: any) => path.family === bus.family && path.kind === 'child');
        expect(Object.keys(bus.highlight_paths).sort()).toEqual(children.map((path: any) => path.child).sort());
        for (const child of children) {
          expect(bus.highlight_paths[child.child]).toBe(orth([descent.points.at(-1), child.points[0]]));
        }
      }
    });
  }
});

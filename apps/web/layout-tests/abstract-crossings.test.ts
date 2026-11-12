import { describe, expect, test } from "bun:test";
// @ts-ignore vendored ESM geometry helpers
import { countAbstractCrossings } from "../src/layout/family-graph-engine/abstract-crossings.mjs";

function reference(edges: any[], focus: Set<object> | null = null) {
  let count = 0;
  for (let first = 0; first < edges.length; first++) for (let second = first + 1; second < edges.length; second++) {
    const a = edges[first], b = edges[second];
    if (focus && ![a.parentGroup, a.childGroup, b.parentGroup, b.childGroup].some(group => focus.has(group))) continue;
    if (a.rank !== b.rank || a.family === b.family || a.parentGroup === b.parentGroup || a.childGroup === b.childGroup) continue;
    if ((a.parentX - b.parentX) * (a.childX - b.childX) < 0) count++;
  }
  return count;
}

describe("indexed abstract crossing scores", () => {
  test("reuses rank indexes while proposal-frame coordinates change", () => {
    const groups=Array.from({length:12},()=>({}));
    const edges=Array.from({length:64},(_,index)=>({rank:index%4,family:index,parentGroup:groups[index%12],
      childGroup:groups[(index+3)%12],parentX:index,childX:64-index}));
    const focus=new Set([groups[0],groups[3]]);
    for(let step=0;step<20;step++){
      for(let index=0;index<edges.length;index++){
        edges[index].parentX=(index*13+step*7)%71;
        edges[index].childX=(index*19+step*11)%67;
      }
      expect(countAbstractCrossings(edges)).toBe(reference(edges));
      expect(countAbstractCrossings(edges,focus)).toBe(reference(edges,focus));
    }
  });
  test("matches the original exhaustive comparisons for focused and complete scores", () => {
    let seed = 57189;
    const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
    for (let sample = 0; sample < 500; sample++) {
      const groups = Array.from({ length: 15 }, () => ({}));
      const edges = Array.from({ length: Math.floor(random() * 80) }, () => ({
        family: Math.floor(random() * 12), rank: Math.floor(random() * 8),
        parentGroup: groups[Math.floor(random() * groups.length)], childGroup: groups[Math.floor(random() * groups.length)],
        parentX: Math.floor(random() * 10) + (random() < 0.2 ? 1e-8 : 0), childX: Math.floor(random() * 10),
      }));
      const focus = new Set(groups.filter(() => random() < 0.25));
      for (const selected of [null, focus, new Set(groups), new Set()]) {
        expect(countAbstractCrossings(edges, selected)).toBe(reference(edges, selected));
        expect(countAbstractCrossings(edges, selected)).toBe(reference(edges, selected));
      }
    }
  });
});

import { expect, test } from 'bun:test';
import { hasOnlyRemovedRelationships, hasOnlyChangedPartners } from '../src/layout-changes';

const before = [
  { id: 'a', rels: { parents: [], spouses: ['b'], children: ['child'] } },
  { id: 'b', rels: { parents: [], spouses: ['a'], children: ['child'] } },
  { id: 'child', rels: { parents: ['a', 'b'], spouses: [], children: [] } },
];
test('pure partner removal permits a fresh safe layout while retaining shared children', () => {
  const after = structuredClone(before);
  after[0]!.rels.spouses = []; after[1]!.rels.spouses = [];
  expect(hasOnlyRemovedRelationships(before, after)).toBe(true);
});
test('unchanged and reordered relationships do not bypass incremental constraints', () => {
  const after = structuredClone(before); after.reverse(); after[0]!.rels.parents.reverse();
  expect(hasOnlyRemovedRelationships(before, after)).toBe(false);
});
test('additions and simultaneous replacement are not pure removals', () => {
  const after = structuredClone(before); after[0]!.rels.spouses = ['child'];
  expect(hasOnlyRemovedRelationships(before, after)).toBe(false);
  expect(hasOnlyRemovedRelationships(before, before.slice(0, 2))).toBe(false);
});
test('removing and rejoining partners can rebuild without relaxing parent-generation constraints', () => {
  const after = structuredClone(before); after[0]!.rels.spouses = []; after[1]!.rels.spouses = [];
  expect(hasOnlyChangedPartners(before, after)).toBe(true);
  expect(hasOnlyChangedPartners(after, before)).toBe(true);
  expect(hasOnlyChangedPartners(before, before)).toBe(false);
  after[2]!.rels.parents = ['a'];
  expect(hasOnlyChangedPartners(before, after)).toBe(false);
});

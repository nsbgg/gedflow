import { expect, test } from 'bun:test';
import { createRelationshipPathStyleResolver, createFocusedOtherLinks, getRelationshipPathDash } from '../src/renderers/relationship-path-style';
import { fromCanonicalGenealogyTree } from '../src/domain/genealogy-model';
import type { CanonicalRelationship } from '../src/domain/genealogy-model';
import type { Tree } from '../src/layout/calculate-tree';
import { hydrateLayoutTree, serializeLayoutTree } from '../src/layout/layout-protocol';

const style = { color: '#b04adc', width: 3, lineStyle: 'dashed' as const };
const definitions = [{ id: 'custom:bond', label: 'Bond', type: 'partner' as const, pathStyle: style }];
const relation = (id: string, type: CanonicalRelationship['type'], personIds: string[], childIds: string[] = [], subtype?: string, familyId = 'family'): CanonicalRelationship =>
  ({ id, type, personIds, childIds, subtype, events: [], source: 'user', customData: { familyId } });
const data = (relationships: CanonicalRelationship[]) => fromCanonicalGenealogyTree({
  title: 'Style test', people: ['a', 'b', 'c', 'd'].map(id => ({ id, names: [{ value: id, type: 'birth' }], gender: 'U', events: [], residences: [], notes: [], media: [], rawData: {} })), relationships, images: [],
});

test('extended path patterns remain distinct with gaps wider than the largest round cap', () => {
  expect(getRelationshipPathDash({ lineStyle: 'long-dashed', width: 6 })).toBe('24 10');
  expect(getRelationshipPathDash({ lineStyle: 'dash-dot', width: 6 })).toBe('16 10 0 10');
  expect(getRelationshipPathDash({ lineStyle: 'dash-dot-dot', width: 6 })).toBe('16 10 0 10 0 10');
});

test('partner styling ignores children carried in the same family path metadata', () => {
  const resolve = createRelationshipPathStyleResolver(data([
    relation('bond', 'partner', ['a', 'b'], [], 'custom:bond'),
    relation('birth', 'parent_child', ['a', 'b'], ['c']),
  ]), definitions);
  expect(resolve({ kind: 'partner', family_id: 'family', person_ids: ['a', 'b', 'c'] })).toEqual(style);
  expect(resolve({ kind: 'child', family_id: 'family', child_id: 'c', person_ids: ['a', 'b', 'c'] })).toBeUndefined();
});

test('typed child branches stay separate and mixed shared trunks stay neutral', () => {
  const resolve = createRelationshipPathStyleResolver(data([
    relation('bond', 'parent_child', ['a', 'b'], ['c'], 'custom:bond'),
    relation('birth', 'parent_child', ['a', 'b'], ['d']),
  ]), [{ ...definitions[0]!, type: 'parent_child' }]);
  expect(resolve({ kind: 'child', family_id: 'family', child_id: 'c' })).toEqual(style);
  expect(resolve({ kind: 'child', family_id: 'family', child_id: 'd' })).toBeUndefined();
  expect(resolve({ kind: 'bus', family_id: 'family' })).toBeUndefined();
  expect(resolve({ kind: 'descent', family_id: 'family' })).toBeUndefined();
});

test('focused links resolve explicit roles in either ancestry direction', () => {
  const resolve = createRelationshipPathStyleResolver(data([relation('bond', 'guardian', ['a'], ['c'], 'custom:bond')]), [{ ...definitions[0]!, type: 'guardian' }]);
  const node = (id: string) => ({ data: { id } });
  expect(resolve({ source: [node('a')], target: node('c'), is_ancestry: false })).toEqual(style);
  expect(resolve({ source: node('c'), target: [node('a')], is_ancestry: true })).toEqual(style);
  expect(resolve({ source: node('a'), target: node('b'), spouse: true })).toBeUndefined();
});

test('design selection is stable for overlapping facts and does not leak across family IDs', () => {
  const resolve = createRelationshipPathStyleResolver(data([
    relation('second', 'partner', ['a', 'b'], [], 'custom:z'),
    relation('first', 'partner', ['a', 'b'], [], 'custom:bond'),
    relation('unrelated', 'partner', ['a', 'b'], [], undefined, 'other-family'),
  ]), [...definitions, { ...definitions[0]!, id: 'custom:z', pathStyle: { color: '#008800' } }]);
  expect(resolve({ kind: 'partner', family_id: 'family' })).toEqual(style);
  expect(resolve({ kind: 'partner', family_id: 'other-family' })).toBeUndefined();
});

test('older saved layout IDs recover branch styles without new path metadata', () => {
  const resolve = createRelationshipPathStyleResolver(data([relation('bond', 'guardian', ['a'], ['c'], 'custom:bond')]), [{ ...definitions[0]!, type: 'guardian' }]);
  expect(resolve({ id: 'family:child:c', kind: 'child', person_ids: ['a', 'c'] })).toEqual(style);
});

test('redacted family metadata still styles inferred family branches', () => {
  const people = data([relation('bond', 'guardian', ['a'], ['c'], 'custom:bond')]);
  for (const person of people) for (const raw of person.data.relations) {
    delete raw.familyId;
    delete raw.customData;
  }
  const resolve = createRelationshipPathStyleResolver(people, [{ ...definitions[0]!, type: 'guardian' }]);
  expect(resolve({ kind: 'child', family_id: 'inferred:a,c', child_id: 'c' })).toEqual(style);
});

test('partial imported designs have the same visible defaults as the design editor', () => {
  const resolve = createRelationshipPathStyleResolver(data([relation('bond', 'partner', ['a', 'b'], [], 'custom:bond')]), [{ ...definitions[0]!, pathStyle: { color: '#123456' } }]);
  expect(resolve({ kind: 'partner', family_id: 'family' })).toEqual({ color: '#123456', width: 2, lineStyle: 'solid' });
  const defaultColor = createRelationshipPathStyleResolver(data([relation('bond', 'partner', ['a', 'b'], [], 'custom:bond')]), [{ ...definitions[0]!, pathStyle: { lineStyle: 'dashed' } }]);
  expect(defaultColor({ kind: 'partner', family_id: 'family' })).toEqual({ color: '#696969', width: 2, lineStyle: 'dashed' });
  expect(getRelationshipPathDash({ lineStyle: 'dashed', width: 6 })).toBe('8 8');
  expect(getRelationshipPathDash({ lineStyle: 'dotted', width: 6 })).toBe('0 10');
  expect(getRelationshipPathDash({ lineStyle: 'solid' })).toBeNull();
});

test('focused other connections render only between visible participants without duplicating existing pairs', () => {
  const people = data([relation('bond', 'other', ['a', 'b'], [], 'custom:bond')]);
  const tree = { data_stash: people, data: people.slice(0, 2).map((person, i) => ({ data: person, x: i * 100, y: 0, depth: 0 })) } as Tree;
  const types = [{ ...definitions[0]!, type: 'other' as const }];
  const links = createFocusedOtherLinks(tree, [], types);
  expect(links).toHaveLength(1);
  expect(links[0]!.person_ids).toEqual(['a', 'b']);
  expect(createFocusedOtherLinks(tree, links, types)).toEqual([]);
  expect(createFocusedOtherLinks({ ...tree, data: tree.data.slice(0, 1) }, [], types)).toEqual([]);
  expect(createFocusedOtherLinks({ ...tree, show_all_people: true }, [], types)).toEqual([]);
  expect(createRelationshipPathStyleResolver(people, types)(links[0]!)).toEqual(style);
});

test('layout transport retains family and child roles needed to style shared family paths', () => {
  const people = data([relation('bond', 'guardian', ['a'], ['c'], 'custom:bond')]);
  const tree = { data_stash: people, data: people.map((person, i) => ({ data: person, x: i * 100, y: 0, depth: 0 })), dim: { width: 400, height: 100, x_off: 0, y_off: 0 }, main_id: 'a', is_horizontal: false } as Tree;
  const link = { id: 'family:child:c', d: [[0, 0], [100, 0]], _d: () => [[0, 0], [100, 0]], curve: false, depth: 0, is_ancestry: false, source: tree.data[0]!, target: tree.data[2]!, kind: 'child', family_id: 'family', child_id: 'c' } as const;
  const restored = hydrateLayoutTree(serializeLayoutTree(tree, [link as any]), people);
  expect(restored.graph_links![0]).toMatchObject({ family_id: 'family', child_id: 'c' });
  expect(createRelationshipPathStyleResolver(people, [{ ...definitions[0]!, type: 'guardian' }])(restored.graph_links![0]!)).toEqual(style);
});

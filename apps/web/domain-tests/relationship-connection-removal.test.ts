import { expect, test } from 'bun:test';
import { fromCanonicalGenealogyTree, type CanonicalGenealogyTree } from '../src/domain/genealogy-model';
import { listRelationships, removeRelationshipConnection } from '../src/utils/relationship-editing';
import { toObservableFamilyModel } from '../src/layout/observable-family';
import { createGedflowJson, parseGedflowJson } from '../src/utils/gedflow-json';

const tree: CanonicalGenealogyTree = { title: 'Family', images: [],
  people: ['a', 'b', 'c', 'd'].map(id => ({ id, gender: 'U', names: [{ value: id, type: 'birth' }], events: [], notes: [], residences: [], media: [], rawData: {} })),
  relationships: [{ id: 'family-fact', type: 'parent_child', subtype: 'adopted', personIds: ['a', 'b'], childIds: ['c', 'd'],
    startDate: '2000', endDate: '2020', events: [{ type: 'ADOP', sources: ['record'] }], source: 'gedcom', customData: { familyId: 'original-family', note: 'preserve' } }],
};
const edges = (data: ReturnType<typeof fromCanonicalGenealogyTree>) => listRelationships(data)
  .filter(relation => relation.type === 'parent_child' || relation.type === 'guardian')
  .flatMap(relation => relation.personIds.flatMap(parent => relation.childIds.map(child => `${parent}:${child}`))).sort();

test('removing a parent row removes only that parent-child connection and preserves other family edges', () => {
  const before = fromCanonicalGenealogyTree(tree);
  const snapshot = structuredClone(before);
  const after = removeRelationshipConnection(before, 'family-fact', 'c', 'a');
  expect(edges(after)).toEqual(['a:d', 'b:c', 'b:d']);
  expect(before).toEqual(snapshot);
  const facts = listRelationships(after);
  expect(facts).toHaveLength(2);
  expect(facts.filter(fact => fact.id === 'family-fact')).toHaveLength(1);
  for (const fact of facts) expect(fact).toMatchObject({ subtype: 'adopted', startDate: '2000', endDate: '2020', events: [{ type: 'ADOP', sources: ['record'] }], customData: { note: 'preserve' } });
  const modelEdges = toObservableFamilyModel(after).families.flatMap(family => family.spouses.flatMap(parent => family.children.map(child => `${parent}:${child}`))).sort();
  expect(modelEdges).toEqual(['a:d', 'b:c', 'b:d']);
});

test('removing a child row works in the opposite direction and survives JSON without restoring the link', () => {
  const data = fromCanonicalGenealogyTree({ ...tree, relationships: [
    ...tree.relationships,
    { id: 'couple', type: 'partner', personIds: ['a', 'b'], childIds: [], events: [], source: 'gedcom', customData: { familyId: 'original-family' } },
  ] });
  const after = removeRelationshipConnection(data, 'family-fact', 'a', 'c');
  const restored = parseGedflowJson(JSON.parse(JSON.stringify(createGedflowJson(after))));
  expect(edges(restored)).toEqual(['a:d', 'b:c', 'b:d']);
  expect(listRelationships(restored).find(relation => relation.id === 'couple')).toMatchObject({ personIds: ['a', 'b'], childIds: [] });
  expect(toObservableFamilyModel(restored).families.flatMap(family => family.spouses.flatMap(parent => family.children.map(child => `${parent}:${child}`))).sort())
    .toEqual(['a:d', 'b:c', 'b:d']);
});

test.each(['parent_child', 'guardian'] as const)('single remaining %s group keeps its fact ID and drops only the selected participant edge', type => {
  const data = fromCanonicalGenealogyTree({ ...tree, relationships: [{ ...tree.relationships[0], type, childIds: ['c'] }] });
  const after = removeRelationshipConnection(data, 'family-fact', 'c', 'a');
  expect(listRelationships(after)).toEqual([expect.objectContaining({ id: 'family-fact', type, personIds: ['b'], childIds: ['c'] })]);
  expect(edges(after)).toEqual(['b:c']);
});

test('the last edge removes only that typed fact while independent facts between the same people remain', () => {
  const fact = { ...tree.relationships[0], personIds: ['a'], childIds: ['c'] };
  const data = fromCanonicalGenealogyTree({ ...tree, relationships: [fact, { ...fact, id: 'other-fact', subtype: 'biological' }] });
  const after = removeRelationshipConnection(data, 'family-fact', 'a', 'c');
  expect(listRelationships(after)).toEqual([expect.objectContaining({ id: 'other-fact', subtype: 'biological', personIds: ['a'], childIds: ['c'] })]);
});

test.each(['partner', 'other'] as const)('%s rows remove their own fact and preserve unrelated facts and people', type => {
  const data = fromCanonicalGenealogyTree({ ...tree, relationships: [
    ...tree.relationships,
    { id: 'pair', type, personIds: ['a', 'b'], childIds: [], events: [], source: 'user' },
  ] });
  const after = removeRelationshipConnection(data, 'pair', 'b', 'a');
  expect(after.map(person => person.id)).toEqual(['a', 'b', 'c', 'd']);
  expect(listRelationships(after).map(relation => relation.id)).toEqual(['family-fact']);
  expect(edges(after)).toEqual(['a:c', 'a:d', 'b:c', 'b:d']);
});

test('stale, self and same-role requests fail without mutating the data', () => {
  const data = fromCanonicalGenealogyTree(tree), before = structuredClone(data);
  expect(() => removeRelationshipConnection(data, 'missing', 'a', 'c')).toThrow('no longer');
  expect(() => removeRelationshipConnection(data, 'family-fact', 'missing', 'c')).toThrow('no longer');
  expect(() => removeRelationshipConnection(data, 'family-fact', 'a', 'a')).toThrow();
  expect(() => removeRelationshipConnection(data, 'family-fact', 'a', 'b')).toThrow('parent-child');
  expect(() => removeRelationshipConnection(data, 'family-fact', 'c', 'd')).toThrow('parent-child');
  expect(data).toEqual(before);
});

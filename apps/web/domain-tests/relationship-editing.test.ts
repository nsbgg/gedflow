import { expect, test } from 'bun:test';
import { fromCanonicalGenealogyTree, toCanonicalGenealogyTree, type CanonicalGenealogyTree } from '../src/domain/genealogy-model';
import { createGedflowJson, parseGedflowJson } from '../src/utils/gedflow-json';
import { listRelationships, saveRelationship, removeRelationship } from '../src/utils/relationship-editing';
import { toObservableFamilyModel } from '../src/layout/observable-family';
import calculateTree from '../src/layout/calculate-tree';
import { createGedcom } from '../src/utils/gedcom-export';
import { parseGedcom } from '../src/utils/gedcom';
import { removePersonFromTree } from '../src/utils/delete-person';

const people = ['parent', 'child', 'other'].map(id => ({ id, gender: 'U' as const,
  names: [{ value: id, type: 'birth' }], notes: [], events: [], residences: [], media: [], rawData: {} }));
const tree: CanonicalGenealogyTree = { title: 'Family', people, images: [], relationships: [
  { id: 'birth-fact', type: 'parent_child', subtype: 'biological', personIds: ['parent'], childIds: ['child'], events: [], source: 'user' },
  { id: 'adoption-fact', type: 'parent_child', subtype: 'adopted', personIds: ['parent'], childIds: ['child'], startDate: '2005', events: [], source: 'user' },
  { id: 'guardian-fact', type: 'guardian', personIds: ['other'], childIds: ['child'], events: [], source: 'user' },
] };

test('changing only a relationship subtype preserves the shared family layout unit', () => {
  const data = fromCanonicalGenealogyTree({ ...tree, relationships: [
    { id: 'pair', type: 'partner', subtype: 'married', personIds: ['parent', 'other'], childIds: [], events: [], source: 'user', customData: { familyId: 'original-family' } },
    { id: 'child', type: 'parent_child', subtype: 'biological', personIds: ['parent', 'other'], childIds: ['child'], events: [], source: 'user', customData: { familyId: 'original-family' } },
  ] });
  const positions = (input: typeof data) => calculateTree(input, {
    main_id: 'child', show_all_people: true, layout_mode: 'fast',
  }).data.map(person => [person.data.id, person.x, person.y]);
  const originalPositions = positions(data);
  for (const id of ['pair', 'child']) {
    const fact = listRelationships(data).find(relation => relation.id === id)!;
    const edited = saveRelationship(data, { ...fact, subtype: id === 'pair' ? 'divorced' : 'adopted' });
    expect(toObservableFamilyModel(edited).families).toHaveLength(1);
    expect(toCanonicalGenealogyTree(edited).relationships.find(relation => relation.id === id)?.customData?.familyId).toBe('original-family');
    expect(positions(edited)).toEqual(originalPositions);
  }
});

test('GedFlow round trip keeps separate relationship facts, stable IDs and guardian roles', () => {
  const restored = toCanonicalGenealogyTree(parseGedflowJson(createGedflowJson(fromCanonicalGenealogyTree(tree))));
  expect(restored.relationships.map(r => [r.id, r.type, r.subtype, r.personIds, r.childIds, r.startDate])).toEqual(
    tree.relationships.map(r => [r.id, r.type, r.subtype, r.personIds, r.childIds, r.startDate]));
});

test('other relationship types produce a neutral geometric connection without becoming partnership facts', () => {
  const data = fromCanonicalGenealogyTree({ ...tree, relationships: [
    { id: 'sponsor', type: 'other', subtype: 'custom:sponsor', personIds: ['parent', 'other'], childIds: [], events: [], source: 'user' },
  ] });
  const family = toObservableFamilyModel(data).families[0];
  expect(family).toMatchObject({ spouses: ['parent', 'other'], children: [], status: 'partnership' });
  expect(data.find(person => person.id === 'parent')?.rels.spouses).toEqual([]);
  expect(listRelationships(data)[0].type).toBe('other');
});

test('GEDCOM preserves additional names, occupations, education, graduation, residences and labelled links', () => {
  const data = fromCanonicalGenealogyTree({ ...tree, relationships: [] });
  data[0].data.names.push({ value: 'Alternative name', type: 'aka' });
  data[0].data.events = [{ type: 'OCCU', value: 'Teacher', date: '1930', place: 'Berlin' },
    { type: 'EDUC', value: 'University' }, { type: 'GRAD', value: 'Diploma', date: '1935' }];
  data[0].data.residences = [{ place: 'Hamburg', date: '1936' }];
  data[0].data.links = [{ label: 'Biography', url: 'https://example.test/biography' }];
  const restored = parseGedcom(createGedcom(data))[0];
  expect(restored.data.names.map((name: any) => [name.value, name.type])).toEqual([['parent', 'birth'], ['Alternative name', 'aka']]);
  expect(restored.data.events).toMatchObject(data[0].data.events);
  expect(restored.data.residences).toMatchObject(data[0].data.residences);
  expect(restored.data.links).toEqual(data[0].data.links);
});

test('invalid GEDCOM relationship extension cannot silently discard or forge graph participants', () => {
  const prefix = '0 HEAD\n1 _GEDFLOW_RELATIONSHIPS 1\n1 _GEDFLOW_RELATIONSHIP ';
  expect(() => parseGedcom(prefix + '{invalid')).toThrow('Invalid GedFlow relationship');
  const fact = { ...tree.relationships[0], personIds: ['I1'], childIds: ['missing'] };
  expect(() => parseGedcom(prefix + JSON.stringify(fact) + '\n0 @I1@ INDI\n1 NAME Parent\n0 TRLR')).toThrow('missing participants');
});

test('deleting a typed relationship participant removes facts that no longer have both roles', () => {
  const removed = removePersonFromTree(fromCanonicalGenealogyTree(tree), 'child', 'parent');
  expect(listRelationships(removed.data)).toEqual([]);
  const guardianship = fromCanonicalGenealogyTree({ ...tree, relationships: [
    { id: 'guardian-group', type: 'guardian', personIds: ['parent'], childIds: ['child', 'other'], events: [], source: 'user' },
  ] });
  expect(listRelationships(removePersonFromTree(guardianship, 'parent', 'child').data)).toEqual([]);
});

test('relationship edits reject missing participants, self-links, role duplicates and hierarchy cycles', () => {
  const data = fromCanonicalGenealogyTree(tree);
  expect(() => saveRelationship(data, { type: 'partner', personIds: ['parent', 'missing'], childIds: [] })).toThrow('no longer');
  expect(() => saveRelationship(data, { type: 'partner', personIds: ['parent', 'parent'], childIds: [] })).toThrow('two roles');
  expect(() => saveRelationship(data, { type: 'guardian', personIds: ['child'], childIds: ['parent'] })).toThrow('cycle');
  expect(() => saveRelationship(data, { type: 'parent_child', personIds: ['parent'], childIds: [] })).toThrow('at least one child');
  expect(() => saveRelationship(data, { type: 'other', subtype: 'unsafe\nrecord', personIds: ['parent', 'other'], childIds: [] })).toThrow('control');
  expect(listRelationships(data).map(relation => relation.id)).toEqual(['birth-fact', 'adoption-fact', 'guardian-fact']);
});

test('relationship status changes determine the rendered path while old marriage events remain preserved', () => {
  const data = fromCanonicalGenealogyTree({ ...tree, relationships: [
    { id: 'couple', type: 'partner', subtype: 'married', personIds: ['parent', 'other'], childIds: [], events: [{ type: 'MARR', date: '1990' }], source: 'gedcom' },
  ] });
  const divorced = saveRelationship(data, { id: 'couple', type: 'partner', subtype: 'divorced', personIds: ['parent', 'other'], childIds: [], endDate: '2000' });
  expect(toObservableFamilyModel(divorced).families[0].status).toBe('divorced');
  expect(listRelationships(divorced)[0].events).toEqual([{ type: 'MARR', date: '1990' }]);
  const partnership = saveRelationship(divorced, { id: 'couple', type: 'partner', personIds: ['parent', 'other'], childIds: [] });
  expect(toObservableFamilyModel(partnership).families[0].status).toBe('partnership');
});

test('GEDCOM preserves typed facts, custom subtypes, roles and dates without conflating them', () => {
  const customTree: CanonicalGenealogyTree = { ...tree, relationships: [...tree.relationships,
    { id: 'custom-fact', type: 'other', subtype: 'custom:sponsor', personIds: ['parent', 'other'], childIds: [], startDate: 'ABT 2000', endDate: '2010', events: [], source: 'user' },
  ] };
  const restored = toCanonicalGenealogyTree(parseGedcom(createGedcom(fromCanonicalGenealogyTree(customTree))));
  const nameById = new Map(restored.people.map(p => [p.id, p.names[0].value]));
  expect([...restored.relationships].sort((a, b) => a.id.localeCompare(b.id)).map(r => [r.id, r.type, r.subtype, r.personIds.map(id => nameById.get(id)), r.childIds.map(id => nameById.get(id)), r.startDate, r.endDate])).toEqual(
    [...customTree.relationships].sort((a, b) => a.id.localeCompare(b.id)).map(r => [r.id, r.type, r.subtype, r.personIds, r.childIds, r.startDate, r.endDate]));
});

test('editing participants replaces reciprocal edges and imported family metadata while retaining the relationship ID', () => {
  const before = fromCanonicalGenealogyTree(tree);
  const after = saveRelationship(before, { ...tree.relationships[1], personIds: ['other'], subtype: 'custom:godparent', type: 'guardian' });
  const fact = listRelationships(after).find(r => r.id === 'adoption-fact')!;
  expect([fact.type, fact.subtype, fact.personIds, fact.childIds, fact.startDate]).toEqual(['guardian', 'custom:godparent', ['other'], ['child'], '2005']);
  expect(listRelationships(before).find(r => r.id === 'adoption-fact')?.type).toBe('parent_child');
  const withoutBirth = removeRelationship(after, 'birth-fact');
  expect(withoutBirth.find(p => p.id === 'parent')?.rels.children).toEqual([]);
  expect(withoutBirth.find(p => p.id === 'child')?.rels.parents).toEqual(['other']);
  expect(toObservableFamilyModel(withoutBirth).families.some(f => f.spouses.includes('parent') && f.children.includes('child'))).toBe(false);
});

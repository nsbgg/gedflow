import { expect, test } from 'bun:test';
import type { Data } from '../src/types/data';
import { applyPersonDraft, emptyPersonDraft } from '../src/utils/person-draft';
import { createGedflowJson, parseGedflowJson } from '../src/utils/gedflow-json';
import { removePersonRelationship } from '../src/utils/chart-data';
import { toObservableFamilyModel } from '../src/layout/observable-family';

function importedFamily(): Data {
  const partner = { type: 'partner', personIds: ['a', 'b'], familyId: 'marriage', source: 'gedcom', events: [{ type: 'MARR', date: '1900' }] };
  const parent = { type: 'birth', personIds: ['a', 'b', 'child'], familyId: 'family', source: 'gedcom' };
  return parseGedflowJson(createGedflowJson([
    { id: 'a', data: { gender: 'U', label: 'Original', names: [{ value: 'Original', type: 'birth', original: 'Original /Source/' }, { value: 'Alias', type: 'alias' }], relations: [partner, parent] }, rels: { spouses: ['b'], parents: [], children: ['child'] } },
    { id: 'b', data: { gender: 'U', label: 'Partner', relations: [partner, parent] }, rels: { spouses: ['a'], parents: [], children: ['child'] } },
    { id: 'child', data: { gender: 'U', label: 'Child', relations: [parent] }, rels: { spouses: [], parents: ['a', 'b'], children: [] } },
  ]));
}

test('editing an imported name survives persistence and repeated export/import without losing aliases or source spelling', () => {
  const data = importedFamily();
  const original = structuredClone(data);
  const edited = applyPersonDraft(data[0]!, { ...emptyPersonDraft(), personId: 'a', name: 'Updated name' });
  let restored = [edited, ...data.slice(1)];
  for (let index = 0; index < 3; index++) restored = parseGedflowJson(JSON.parse(JSON.stringify(createGedflowJson(restored))));
  expect(restored[0]!.data.label).toBe('Updated name');
  expect(restored[0]!.data.names).toEqual([{ value: 'Updated name', type: 'birth', original: 'Original /Source/' }, { value: 'Alias', type: 'alias', original: undefined }]);
  expect(data).toEqual(original);
});

test('removing imported partners survives repeated round trips while retaining their children and other family metadata', () => {
  const data = importedFamily();
  const original = structuredClone(data);
  let removed = removePersonRelationship(data, 'a', 'spouses', 'b');
  for (let index = 0; index < 3; index++) removed = parseGedflowJson(JSON.parse(JSON.stringify(createGedflowJson(removed))));
  expect(removed.find(person => person.id === 'a')!.rels.spouses).toEqual([]);
  expect(removed.find(person => person.id === 'b')!.rels.spouses).toEqual([]);
  expect(removed.find(person => person.id === 'child')!.rels.parents).toEqual(['a', 'b']);
  expect(createGedflowJson(removed).relationships.some(relation => relation.type === 'partner')).toBe(false);
  expect(toObservableFamilyModel(removed).families.every(family => family.id !== 'marriage')).toBe(true);
  expect(data).toEqual(original);
});

test('removing one parent preserves a separate partner link between the same people', () => {
  const data: Data = ['a', 'b'].map(id => ({ id, data: { gender: 'U', label: id, relationships: [{ personId: id === 'a' ? 'b' : 'a', type: 'spouse' }, { personId: id === 'a' ? 'b' : 'a', type: id === 'a' ? 'parent' : 'child' }] }, rels: { spouses: [id === 'a' ? 'b' : 'a'], parents: id === 'a' ? ['b'] : [], children: id === 'b' ? ['a'] : [] } }));
  const removed = removePersonRelationship(data, 'a', 'parents', 'b');
  expect(removed[0]!.rels.parents).toEqual([]);
  expect(removed[0]!.rels.spouses).toEqual(['b']);
  expect(removed[0]!.data.relationships).toEqual([{ personId: 'b', type: 'spouse' }]);
});

test('partner removal preserves the other pairs of a multi-person record and tolerates unrelated source metadata', () => {
  const data: Data = ['a', 'b', 'c'].map(id => ({ id, data: {
    gender: 'U', label: id, relationships: [null, { custom: 'retained' }],
    relations: [null, { type: 'partner', familyId: 'group', personIds: ['a', 'b', 'c'] }],
  }, rels: { parents: [], spouses: ['a', 'b', 'c'].filter(other => other !== id), children: [] } }));
  const removed = removePersonRelationship(data, 'a', 'spouses', 'b');
  const restored = parseGedflowJson(createGedflowJson(removed));
  expect(restored.find(person => person.id === 'a')!.rels.spouses).toEqual(['c']);
  expect(restored.find(person => person.id === 'b')!.rels.spouses).toEqual(['c']);
  expect(restored.find(person => person.id === 'c')!.rels.spouses.sort()).toEqual(['a', 'b']);
  expect(removed[0]!.data.relationships).toEqual([null, { custom: 'retained' }]);
});

import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { RelationshipEditor } from '../src/components/relationship-editor';
import { fromCanonicalGenealogyTree } from '../src/domain/genealogy-model';

const data = fromCanonicalGenealogyTree({ title: 'Family', images: [],
  people: ['self', 'parent', 'partner', 'child', 'guardian'].map(id => ({ id, gender: 'U', names: [{ value: id, type: 'birth' }], events: [], notes: [], residences: [], media: [], rawData: {} })),
  relationships: [
    { id: 'parents', type: 'parent_child', subtype: 'biological', personIds: ['parent'], childIds: ['self'], events: [], source: 'user' },
    { id: 'partners', type: 'partner', subtype: 'married', personIds: ['self', 'partner'], childIds: [], events: [], source: 'user' },
    { id: 'children', type: 'parent_child', subtype: 'adopted', personIds: ['self'], childIds: ['child'], events: [], source: 'user' },
    { id: 'guardians', type: 'guardian', personIds: ['guardian'], childIds: ['self'], events: [], source: 'user' },
  ],
});

test('relationships retain the original parent, partner and child groups with typed additions', () => {
  const html = renderToStaticMarkup(<RelationshipEditor data={data} personId="self" definitions={[]} onSave={async () => {}} />);
  for (const group of ['Parents', 'Partners', 'Children', 'Guardians']) {
    expect(html).toMatch(new RegExp(`<legend>${group} <span[^>]*>1</span></legend>`));
  }
  expect(html).toContain('relationship-items');
  expect(html).toContain('aria-label="Person to relate"');
  expect(html).toContain('value="biological"');
  expect(html).toContain('Adoptive');
  expect(html).toContain('Marriage');
});

test('relationship creation starts with the opened person and offers custom types directly', () => {
  const html = renderToStaticMarkup(<RelationshipEditor data={data} personId="self" definitions={[
    { id: 'custom:stepsis', label: 'Stepsis', type: 'partner' },
    { id: 'custom:sponsor', label: 'Sponsor', type: 'guardian' },
  ]} onSave={async () => {}} />);
  const creation = html.slice(html.indexOf('relationship-create'));
  expect(creation).toContain('First person');
  expect(creation).toContain('Current person');
  expect(creation.indexOf('First person')).toBeLessThan(creation.indexOf('Person to relate'));
  const typeSelector = creation.match(/<select aria-label="Relationship type"[^>]*>(.*?)<\/select>/)?.[1];
  expect(typeSelector).toContain('value="custom:stepsis"');
  expect(typeSelector).toContain('value="custom:sponsor"');
  expect(typeSelector).toContain('Adoptive parent-child');
  expect(creation).not.toContain('aria-label="Relationship kind"');
});

test('read-only grouped relationships have no editing or removal actions', () => {
  const html = renderToStaticMarkup(<RelationshipEditor data={data} personId="self" definitions={[]} readOnly onSave={async () => {}} />);
  expect(html).toContain('Parents');
  expect(html).not.toContain('Edit relationship');
  expect(html).not.toContain('Remove relationship');
  expect(html).not.toContain('Person to relate');
});

test('custom relationship labels are shown verbatim in grouped rows', () => {
  const custom = structuredClone(data);
  for (const person of custom) for (const relation of person.data.relations || []) {
    if (relation.id === 'children') relation.subtype = 'custom:record';
  }
  const html = renderToStaticMarkup(<RelationshipEditor data={custom} personId="self" definitions={[
    { id: 'custom:record', label: 'Historical parent-child record', type: 'parent_child' },
  ]} readOnly onSave={async () => {}} />);
  expect(html).toContain('Historical parent-child record');
});

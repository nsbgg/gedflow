import { expect, test } from 'bun:test';
import { canonicalDocument, validateDocumentReferences, type CanonicalDocument } from '@gedflow/api/services/tree-document';
import { parseGedcom } from '../src/utils/gedcom';
import { createGedflowJson } from '../src/utils/gedflow-json';

const person = (id: string) => ({ id, gender: 'U', names: [{ type: 'birth', value: id }], events: [], notes: [], residences: [], media: [], rawData: {} });
const document = (relationships: Array<Record<string, unknown>>) => canonicalDocument.parse({ format: 'gedflow', version: 2,
  tree: { title: 'Relationship validation' }, people: ['a', 'b', 'c', 'd'].map(person), relationships, images: [] });
const relation = (type: CanonicalDocument['relationships'][number]['type'], personIds: string[], childIds: string[] = [], source = 'user', id = 'fact') => ({ id, type, personIds, childIds, events: [], source });

test('whole-tree saves reject user-created relationships with invalid participant roles', () => {
  for (const invalid of [
    relation('partner', ['a']), relation('partner', ['a', 'b', 'c']), relation('partner', ['a', 'b'], ['c']),
    relation('parent_child', [], ['c']), relation('parent_child', ['a', 'b', 'd'], ['c']), relation('parent_child', ['a']),
    relation('guardian', [], ['c']), relation('guardian', ['a', 'b', 'd'], ['c']), relation('guardian', ['a']),
    relation('other', ['a']), relation('other', ['a', 'b', 'c']), relation('other', ['a', 'b'], ['c']),
  ]) expect(() => validateDocumentReferences(document([invalid]))).toThrow();
});

test('whole-tree saves reject ancestry cycles across parent and guardian records', () => {
  expect(() => validateDocumentReferences(document([
    relation('parent_child', ['a'], ['b'], 'user', 'parent'),
    relation('guardian', ['b'], ['a'], 'user', 'guardian'),
  ]))).toThrow('cycle');
  expect(() => validateDocumentReferences(document([
    relation('parent_child', ['a'], ['b'], 'gedcom', 'ab'),
    relation('parent_child', ['b'], ['c'], 'gedcom', 'bc'),
    relation('parent_child', ['c'], ['a'], 'gedcom', 'ca'),
  ]))).toThrow('cycle');
});

test('unrelated partner connections and shared descendants do not form ancestry cycles', () => {
  expect(() => validateDocumentReferences(document([
    relation('parent_child', ['a'], ['c'], 'user', 'ac'),
    relation('parent_child', ['b'], ['c'], 'user', 'bc'),
    relation('partner', ['a', 'b'], [], 'user', 'ab'),
    relation('other', ['c', 'a'], [], 'user', 'ca'),
  ]))).not.toThrow();
});

test('preserves imported GEDCOM multi-adult and unknown-parent family records', () => {
  const gedcom = [
    '0 HEAD',
    '0 @a@ INDI', '1 NAME Parent A', '1 FAMS @family@',
    '0 @b@ INDI', '1 NAME Parent B', '1 FAMS @family@',
    '0 @c@ INDI', '1 NAME Parent C', '1 FAMS @family@',
    '0 @child@ INDI', '1 NAME Child', '1 FAMC @family@',
    '0 @unknown@ INDI', '1 NAME Unknown parents', '1 FAMC @incomplete@',
    '0 @family@ FAM', '1 HUSB @a@', '1 WIFE @b@', '1 CHIL @child@',
    '0 @incomplete@ FAM', '1 CHIL @unknown@', '0 TRLR',
  ].join('\n');
  const imported = canonicalDocument.parse(createGedflowJson(parseGedcom(gedcom)));
  expect(imported.relationships.some(item => item.type === 'partner' && item.personIds.length === 3)).toBe(true);
  expect(imported.relationships.some(item => item.type === 'parent_child' && item.personIds.length === 3)).toBe(true);
  expect(imported.relationships.some(item => item.type === 'parent_child' && [...item.personIds, ...item.childIds].includes('unknown'))).toBe(true);
  expect(() => validateDocumentReferences(imported)).not.toThrow();
  // Older exports could retain an unknown-parent family as an opaque one-person
  // fact with no child role. Keep that metadata readable/savable as well.
  expect(() => validateDocumentReferences(document([relation('parent_child', ['a'], [], 'gedcom')]))).not.toThrow();
});

test('validates a deep permitted tree without recursive call-stack limits', () => {
  const deep = canonicalDocument.parse({ format: 'gedflow', version: 2, tree: { title: 'Deep test tree' },
    people: Array.from({ length: 10_000 }, (_, index) => person(`p${index}`)),
    relationships: Array.from({ length: 9_999 }, (_, index) => relation('parent_child', [`p${index}`], [`p${index + 1}`], 'user', `r${index}`)), images: [] });
  expect(() => validateDocumentReferences(deep)).not.toThrow();
});

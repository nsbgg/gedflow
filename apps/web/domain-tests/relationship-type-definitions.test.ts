import { expect, test } from 'bun:test';
import { createGedflowJson } from '../src/utils/gedflow-json';
import { createGedcom } from '../src/utils/gedcom-export';
import { readRelationshipTypeDefinitions, readGedcomRelationshipTypeDefinitions,
  saveRelationshipTypeDefinition, removeRelationshipTypeDefinition } from '../src/utils/relationship-type-definitions';
import { mergeRelationshipTypeDefinitions } from '../src/utils/relationship-type-definitions';
import { saveGuestTree, loadGuestTree, deleteGuestTree } from '../src/storage/guest-tree';
import { exportGuestHistory, applyGuestHistory, previewGuestHistory } from '../src/storage/guest-history';
import { getAccountTree, updateAccountTree } from '../src/auth/tree-api';
import { canonicalDocument, validateDocumentReferences } from '../../../packages/api/src/services/tree-document';

test('custom path designs survive saving, JSON and GEDCOM metadata', () => {
  const definition = { id: 'custom:step', label: 'Stepsis', type: 'partner' as const,
    pathStyle: { color: '#cf7ee8', width: 3, lineStyle: 'dashed' as const } };
  expect(saveRelationshipTypeDefinition([], definition, [])).toEqual([definition]);
  const exported = createGedflowJson([], { relationshipTypes: [definition] });
  expect(readRelationshipTypeDefinitions(JSON.parse(JSON.stringify(exported)))).toEqual([definition]);
  expect(canonicalDocument.parse(exported).tree.relationshipTypes).toEqual([definition]);
  expect(readGedcomRelationshipTypeDefinitions(createGedcom([], { relationshipTypes: [definition] }))).toEqual([definition]);
});

test('path designs reject unsafe colors, unsupported patterns and invalid widths', () => {
  const definition = { id: 'custom:step', label: 'Stepsis', type: 'partner' as const };
  for (const pathStyle of [{ color: 'url(https://example.com/image)' }, { color: '#12345' },
    { lineStyle: 'invalid' }, { width: 0 }, { width: 7 }, { width: '3' }, { extra: 'unexpected' }]) {
    expect(() => readRelationshipTypeDefinitions({ tree: { relationshipTypes: [{ ...definition, pathStyle }] } })).toThrow();
  }
});

test('extended path patterns survive JSON and GEDCOM without losing their identity', () => {
  for (const lineStyle of ['long-dashed', 'dash-dot', 'dash-dot-dot'] as const) {
    const definition = { id: 'custom:extended', label: 'Extended pattern', type: 'partner' as const,
      pathStyle: { color: '#cf7ee8', width: 6, lineStyle } };
    const saved = saveRelationshipTypeDefinition([], definition, []);
    expect(saved).toEqual([definition]);
    expect(readRelationshipTypeDefinitions(createGedflowJson([], { relationshipTypes: saved }))).toEqual([definition]);
    expect(readGedcomRelationshipTypeDefinitions(createGedcom([], { relationshipTypes: saved }))).toEqual([definition]);
  }
});

test('import keeps conflicting path designs separate even when type names match', () => {
  const definition = { id: 'custom:step', label: 'Stepsis', type: 'partner' as const };
  const existing = { ...definition, pathStyle: { color: '#cf7ee8' } };
  const incoming = { ...definition, pathStyle: { color: '#73bde8' } };
  const result = mergeRelationshipTypeDefinitions([existing], [incoming], []);
  expect(result.definitions).toHaveLength(2);
  expect(result.definitions[0]).toEqual(existing);
  expect(result.definitions[1]!.id).not.toBe(definition.id);
  expect(result.definitions[1]!.pathStyle).toEqual({ color: '#73bde8' });
  expect(mergeRelationshipTypeDefinitions([existing], [existing], []).definitions).toEqual([existing]);
});

test('unused custom relationship types survive JSON export/import in an empty tree', () => {
  const definitions = [{ id: 'custom:godparent', label: 'Godparent', type: 'guardian' as const }];
  const exported = createGedflowJson([], { relationshipTypes: definitions });
  const imported = JSON.parse(JSON.stringify(exported));
  expect(readRelationshipTypeDefinitions(imported)).toEqual(definitions);
  expect(exported.people).toEqual([]);
});

test('additional import remaps conflicting custom type IDs without changing existing or imported meanings', () => {
  const existing = [{ id: 'custom:connection', label: 'Godparent', type: 'guardian' as const }];
  const imported = [{ id: 'custom:connection', label: 'Colleague', type: 'other' as const }];
  const data = [{ id: 'a', data: { gender: 'U' as const, relations: [
    { type: 'other', subtype: 'custom:connection', personIds: ['a', 'b'] },
  ] }, rels: { parents: [], spouses: [], children: [] } }];
  const merged = mergeRelationshipTypeDefinitions(existing, imported, data);
  expect(merged.definitions).toHaveLength(2);
  expect(merged.definitions[0]).toEqual(existing[0]);
  expect(merged.definitions[1]).toMatchObject({ label: 'Colleague', type: 'other' });
  expect(merged.definitions[1]!.id).not.toBe('custom:connection');
  expect(merged.data[0]!.data.relations[0].subtype).toBe(merged.definitions[1]!.id);
  expect(data[0]!.data.relations[0]!.subtype).toBe('custom:connection');
  expect(mergeRelationshipTypeDefinitions(existing, existing, []).definitions).toEqual(existing);
});

test('type management retains stable IDs and protects the meaning of types in use', () => {
  const definition = { id: 'custom:godparent', label: 'Godparent', type: 'guardian' as const };
  const data = [{ id: 'a', data: { gender: 'U' as const, relations: [{ type: 'guardian', subtype: definition.id, personIds: ['a', 'b'] }] }, rels: { parents: [], spouses: [], children: [] } }];
  expect(saveRelationshipTypeDefinition([definition], { ...definition, label: 'Sponsor' }, data)).toEqual([{ ...definition, label: 'Sponsor' }]);
  expect(() => saveRelationshipTypeDefinition([definition], { ...definition, type: 'partner' }, data)).toThrow('in use');
  expect(() => removeRelationshipTypeDefinition([definition], definition.id, data)).toThrow('in use');
  expect(removeRelationshipTypeDefinition([definition], definition.id, [])).toEqual([]);
});

test('custom type IDs use the relationship save limit of 100 characters at management and import boundaries', () => {
  const definition = { id: `custom:${'x'.repeat(93)}`, label: 'Colleague', type: 'other' as const };
  expect(saveRelationshipTypeDefinition([], definition, [])).toEqual([definition]);
  expect(readRelationshipTypeDefinitions(createGedflowJson([], { relationshipTypes: [definition] }))).toEqual([definition]);
  const tooLong = { ...definition, id: `custom:${'x'.repeat(94)}` };
  expect(() => saveRelationshipTypeDefinition([], tooLong, [])).toThrow();
  expect(() => readRelationshipTypeDefinitions({ tree: { relationshipTypes: [tooLong] } })).toThrow();
});

test('import rejects malformed or duplicated definitions and reads GEDCOM header extensions', () => {
  const definition = { id: 'custom:godparent', label: 'Godparent', type: 'guardian' as const };
  expect(() => readRelationshipTypeDefinitions({ tree: { relationshipTypes: [definition, definition] } })).toThrow('unique');
  expect(() => readRelationshipTypeDefinitions({ tree: { relationshipTypes: [{ ...definition, type: 'invalid' }] } })).toThrow();
  const gedcom = `0 HEAD\r\n1 _GEDFLOW_RELATIONSHIP_TYPE ${JSON.stringify(definition)}\r\n0 TRLR\r\n`;
  expect(readGedcomRelationshipTypeDefinitions(gedcom)).toEqual([definition]);
  expect(() => readGedcomRelationshipTypeDefinitions('0 HEAD\n1 _GEDFLOW_RELATIONSHIP_TYPE broken')).toThrow('invalid custom');
  expect(readGedcomRelationshipTypeDefinitions(`0 HEAD\n0 @I1@ INDI\n1 _GEDFLOW_RELATIONSHIP_TYPE ${JSON.stringify(definition)}`)).toEqual([]);
});

test('account saves without explicit types preserve the loaded tree definitions', async () => {
  const originalFetch = globalThis.fetch;
  const definition = { id: 'custom:godparent', label: 'Godparent', type: 'guardian' as const };
  const id = 'type-cache-test';
  const document = createGedflowJson([], { relationshipTypes: [definition] });
  let updatedDocument: unknown;
  globalThis.fetch = (async (_input: unknown, init?: RequestInit) => {
    if (init?.method === 'POST') {
      updatedDocument = JSON.parse(String(init.body)).data;
      return new Response(JSON.stringify({ result: { data: { updated: true, revision: 2 } } }));
    }
    return new Response(JSON.stringify({ result: { data: { id, revision: 1, title: 'Empty', data: document } } }));
  }) as typeof fetch;
  try {
    await getAccountTree(id);
    await updateAccountTree(id, [], 'Renamed');
    expect(readRelationshipTypeDefinitions(updatedDocument)).toEqual([definition]);
  } finally { globalThis.fetch = originalFetch; }
});

test('server rejects deleting or changing the kind of a referenced custom type', () => {
  const people = ['a', 'b'].map(id => ({ id, data: { gender: 'U' as const, name: id }, rels: { parents: [], spouses: [], children: [] } }));
  const document = canonicalDocument.parse({ ...createGedflowJson(people), relationships: [{ id: 'custom-edge', type: 'guardian',
    subtype: 'custom:godparent', personIds: ['a'], childIds: ['b'], events: [], source: 'user' }] });
  expect(() => validateDocumentReferences(document)).toThrow('custom relationship type');
  document.tree.relationshipTypes = [{ id: 'custom:godparent', label: 'Godparent', type: 'partner' }];
  expect(() => validateDocumentReferences(document)).toThrow('custom relationship type');
  document.tree.relationshipTypes = [{ id: 'custom:godparent', label: 'Godparent', type: 'guardian' }];
  expect(() => validateDocumentReferences(document)).not.toThrow();
});

test('guest storage retains unused types and preserves them when later saves omit metadata', async () => {
  const originalLocal = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const originalSession = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  const store = () => {
    const values = new Map<string, string>();
    return { getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value); }, removeItem: (key: string) => values.delete(key) };
  };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: store() });
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: store() });
  try {
    const definitions = [{ id: 'custom:godparent', label: 'Godparent', type: 'guardian' as const }];
    await saveGuestTree([], undefined, undefined, 'update_tree', 'Empty tree', definitions);
    expect((await loadGuestTree())?.relationshipTypes).toEqual(definitions);
    await saveGuestTree([], undefined);
    expect((await loadGuestTree())?.relationshipTypes).toEqual(definitions);
    await saveGuestTree([], undefined, undefined, 'update_tree', undefined, [{ ...definitions[0]!, label: 'Sponsor' }]);
    const archive = await exportGuestHistory();
    expect(readRelationshipTypeDefinitions((archive.entries.at(-1)?.after as any)?.document)).toEqual([{ ...definitions[0]!, label: 'Sponsor' }]);
    await applyGuestHistory(await previewGuestHistory(2, 'undo'));
    expect((await loadGuestTree())?.relationshipTypes).toEqual(definitions);
    await deleteGuestTree();
  } finally {
    if (originalLocal) Object.defineProperty(globalThis, 'localStorage', originalLocal); else Reflect.deleteProperty(globalThis, 'localStorage');
    if (originalSession) Object.defineProperty(globalThis, 'sessionStorage', originalSession); else Reflect.deleteProperty(globalThis, 'sessionStorage');
  }
});

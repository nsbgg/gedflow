import { expect, test } from 'bun:test';
import { createGedflowJson, parseGedflowJson } from '../src/utils/gedflow-json';
import { createGedcom } from '../src/utils/gedcom-export';
import { parseGedcom } from '../src/utils/gedcom';
import { canonicalDocument, validateDocumentReferences } from '../../../packages/api/src/services/tree-document';
import { researchDataSchema, emptyResearchData, readResearchData, readGedcomResearchData, mergeResearchData, type ResearchData } from '@gedflow/api/domain/research';
import { getAccountTree, updateAccountTree } from '../src/auth/tree-api';
import { saveGuestTree, loadGuestTree, deleteGuestTree } from '../src/storage/guest-tree';
import { exportGuestHistory, applyGuestHistory, previewGuestHistory } from '../src/storage/guest-history';
import { compactHistoryArchive, expandHistoryArchive } from '@gedflow/api/domain/history-archive';

const people = [{ id: 'alice', data: { gender: 'F' as const, label: 'Alice' }, rels: { parents: [], spouses: [], children: [] } }];
const research: ResearchData = { notes: [
  { id: 'root', title: 'Family origins', text: 'Überlieferung\nA second line', personIds: ['alice'], sources: [{ title: 'Register', url: 'https://example.test/register', citation: 'Page 7' }] },
  { id: 'child', parentId: 'root', title: 'Open question', text: 'Verify the date', personIds: [], sources: [] },
], media: [{ id: 'photo', title: 'Family home', src: 'data:image/png;base64,AAAA', date: '1920', personIds: ['alice'], place: { name: 'Berlin', lat: 52.52, lon: 13.405 } }] };

test('research survives canonical JSON including nested notes, citations and media locations', () => {
  const document = createGedflowJson(people, { research });
  expect(readResearchData(JSON.parse(JSON.stringify(document)))).toEqual(research);
  expect(canonicalDocument.parse(document).tree.research).toEqual(research);
  expect(() => validateDocumentReferences(canonicalDocument.parse(document))).not.toThrow();
  expect(parseGedflowJson(document)[0]?.id).toBe('alice');
  expect(readResearchData(createGedflowJson(people))).toEqual(emptyResearchData());
});

test('GEDCOM research roundtrip preserves text and maps linked people to exported IDs', () => {
  const text = createGedcom(people, { research });
  const imported = readGedcomResearchData(text);
  expect(imported.notes[0]).toEqual({ ...research.notes[0]!, personIds: ['I1'] });
  expect(imported.notes[1]).toEqual(research.notes[1]);
  expect(imported.media[0]).toEqual({ ...research.media[0]!, personIds: ['I1'] });
  expect(parseGedcom(text).map(person => person.id)).toEqual(['I1']);
});

test('export can omit research from JSON, GEDCOM and all included history snapshots without changing stored data', () => {
  const snapshot = createGedflowJson(people, { research });
  const history = { version: 1, entries: [{ revision: 1, before: null, after: { title: 'Family', document: snapshot } },
    { revision: 2, before: { title: 'Family', document: snapshot }, after: { title: 'Family', document: { ...snapshot, history: { version: 1, entries: [{ after: { document: snapshot } }] } } } }] };
  const before = JSON.stringify({ research, history });
  const exported = createGedflowJson(people, { research, history, includeResearch: false });
  expect(exported.tree).not.toHaveProperty('research');
  expect(JSON.stringify(exported)).not.toContain('Family origins');
  expect(JSON.stringify(exported)).not.toContain('data:image/png');
  expect(JSON.stringify(exported.history)).not.toContain('"research"');
  expect((exported.history as typeof history).entries).toHaveLength(2);
  expect(parseGedflowJson(exported).map(person => person.id)).toEqual(['alice']);
  const gedcom = createGedcom(people, { research, includeResearch: false });
  expect(gedcom).not.toContain('_GEDFLOW_RESEARCH');
  expect(parseGedcom(gedcom).map(person => person.id)).toEqual(['I1']);
  expect(JSON.stringify({ research, history })).toBe(before);
  expect(readResearchData(createGedflowJson(people, { research, includeResearch: true }))).toEqual(research);
  expect(readGedcomResearchData(createGedcom(people, { research, includeResearch: true })).notes).toHaveLength(2);
});

test('excluding research repacks compact history and nested archives without unused private dictionary strings', () => {
  const privateResearch = { ...research, notes: research.notes.map(note => ({ ...note, text: 'PRIVATE_RESEARCH_PAYLOAD'.repeat(100) })) };
  const avatar = `data:image/jpeg;base64,${'BBBB'.repeat(1024)}`;
  const data = [{ ...people[0]!, data: { ...people[0]!.data, images: [{ id: 'portrait', src: avatar, name: 'Portrait' }] } }];
  const document = createGedflowJson(data, { research: privateResearch });
  const entry = { revision: 1, actorName: 'Example', source: 'web' as const, operation: 'update_tree', targetRevision: null, createdAt: new Date('2026-01-01T00:00:00Z'), before: null, after: { title: 'Family', document } };
  const nested = compactHistoryArchive({ version: 1, entries: [entry] });
  const archive = compactHistoryArchive({ version: 1, entries: [{ ...entry, after: { title: 'Family', document: { ...document, history: nested } } }] });
  expect(JSON.stringify(archive)).toContain('PRIVATE_RESEARCH_PAYLOAD');
  const before = JSON.stringify(archive);
  const exported = createGedflowJson(data, { research: privateResearch, history: archive, includeResearch: false });
  expect(JSON.stringify(exported)).not.toContain('PRIVATE_RESEARCH_PAYLOAD');
  expect(JSON.stringify(exported)).not.toContain('Family origins');
  const expanded = expandHistoryArchive(exported.history);
  const after = expanded.entries[0]!.after.document as Record<string, unknown>;
  expect(readResearchData(after)).toEqual(emptyResearchData());
  expect(readResearchData(expandHistoryArchive(after.history).entries[0]!.after.document)).toEqual(emptyResearchData());
  expect(parseGedflowJson(after)[0]!.data.images).toEqual([{ id: 'portrait', src: avatar, name: 'Portrait' }]);
  expect(JSON.stringify(archive)).toBe(before);
  expect((exported.history as { version: number }).version).toBe(2);
});

test('account history transport requests and sends compact archives while legacy archives still roundtrip', async () => {
  const { exportTreeHistoryArchive, importTreeHistoryArchive } = await import('../src/auth/tree-api');
  const document = createGedflowJson(people, { research });
  const history = { version: 1 as const, entries: [{ revision: 1, actorName: 'Example', source: 'web' as const, operation: 'update_tree', targetRevision: null, createdAt: '2026-01-01T00:00:00Z', before: null, after: { title: 'Family', document } }] };
  const originalFetch = globalThis.fetch;
  let exportedCompact = false;
  let postedArchive: unknown;
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    if (init?.method === 'POST') { postedArchive = JSON.parse(String(init.body)).archive; return new Response(JSON.stringify({ result: { data: { revision: 2 } } })); }
    exportedCompact = JSON.parse(new URL(String(input)).searchParams.get('input')!).compact === true;
    return new Response(JSON.stringify({ result: { data: compactHistoryArchive(history) } }));
  }) as typeof fetch;
  try {
    const exported = await exportTreeHistoryArchive('history-transport');
    expect(exportedCompact).toBe(true);
    expect(exported.version).toBe(2);
    await importTreeHistoryArchive('history-transport', history);
    expect((postedArchive as { version: number }).version).toBe(2);
    expect(readResearchData(expandHistoryArchive(postedArchive).entries[0]!.after.document)).toEqual(research);
  } finally { globalThis.fetch = originalFetch; }
});

test('research validation rejects unsafe URLs, impossible coordinates, duplicate IDs and note cycles', () => {
  for (const src of ['javascript:alert(1)', 'data:image/svg+xml;base64,AAAA', 'file:///secret', 'https://user:secret@example.test/a.jpg']) {
    expect(() => researchDataSchema.parse({ notes: [], media: [{ ...research.media[0], src }] })).toThrow();
  }
  expect(() => researchDataSchema.parse({ notes: [], media: [{ ...research.media[0], place: { name: 'Invalid', lat: 91, lon: 0 } }] })).toThrow();
  expect(() => researchDataSchema.parse({ notes: [research.notes[0], research.notes[0]], media: [] })).toThrow();
  expect(() => researchDataSchema.parse({ notes: [{ ...research.notes[0], parentId: 'child' }, research.notes[1]], media: [] })).toThrow();
  expect(() => researchDataSchema.parse({ notes: [{ ...research.notes[0], parentId: 'missing' }], media: [] })).toThrow();
  const document = canonicalDocument.parse(createGedflowJson(people, { research }));
  document.tree.research!.notes[0]!.personIds = ['another-tree-person'];
  expect(() => validateDocumentReferences(document)).toThrow('Research');
});

test('merging research remaps imported note ancestry and preserves existing items', () => {
  const merged = mergeResearchData(research, research);
  expect(merged.notes).toHaveLength(4);
  expect(merged.media).toHaveLength(2);
  expect(merged.notes.slice(0, 2)).toEqual(research.notes);
  expect(merged.notes[2]!.id).not.toBe('root');
  expect(merged.notes[3]!.parentId).toBe(merged.notes[2]!.id);
  expect(() => researchDataSchema.parse(merged)).not.toThrow();
});

test('exports retain research after person deletion while removing dangling person links', () => {
  expect(readResearchData(createGedflowJson([], { research })).notes[0]!.personIds).toEqual([]);
  const exported = readGedcomResearchData(createGedcom([], { research }));
  expect(exported.media[0]!.personIds).toEqual([]);
  expect(exported.media[0]!.title).toBe('Family home');
});

test('ordinary account edits retain loaded research and prune links when deleting a person', async () => {
  const originalFetch = globalThis.fetch;
  let saved: unknown;
  globalThis.fetch = (async (_input: unknown, init?: RequestInit) => {
    if (init?.method === 'POST') {
      saved = JSON.parse(String(init.body)).data;
      return new Response(JSON.stringify({ result: { data: { updated: true, revision: 2 } } }));
    }
    return new Response(JSON.stringify({ result: { data: { id: 'research-cache', revision: 1, title: 'Family', data: createGedflowJson(people, { research }) } } }));
  }) as typeof fetch;
  try {
    await getAccountTree('research-cache');
    await updateAccountTree('research-cache', people, 'Renamed');
    expect(readResearchData(saved)).toEqual(research);
    await updateAccountTree('research-cache', [], undefined, 'delete_person');
    expect(readResearchData(saved).notes[0]!.personIds).toEqual([]);
    expect(readResearchData(saved).media[0]!.personIds).toEqual([]);
    expect(readResearchData(saved).notes[0]!.text).toBe(research.notes[0]!.text);
  } finally { globalThis.fetch = originalFetch; }
});

test('guest research survives ordinary edits and participates in undo and history export', async () => {
  const originalLocal = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const originalSession = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  const store = () => {
    const values = new Map<string, string>();
    return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value), removeItem: (key: string) => values.delete(key) };
  };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: store() });
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: store() });
  try {
    await saveGuestTree(people, undefined, undefined, 'update_tree', 'Family', [], research);
    await saveGuestTree(people);
    expect((await loadGuestTree())!.research).toEqual(research);
    const changed = { ...research, notes: research.notes.map(note => ({ ...note, title: 'Changed title' })) };
    await saveGuestTree(people, undefined, undefined, 'update_tree', undefined, undefined, changed);
    const archive = await exportGuestHistory();
    expect(archive.entries).toHaveLength(2);
    expect(readResearchData(archive.entries[1]!.before?.document)).toEqual(research);
    expect(readResearchData(archive.entries[1]!.after.document)).toEqual(changed);
    const preview = await previewGuestHistory(2, 'undo');
    expect(preview.differences.some(item => item.field === 'research')).toBe(true);
    await applyGuestHistory(preview);
    expect((await loadGuestTree())!.research).toEqual(research);
    await deleteGuestTree();
    expect(await loadGuestTree()).toBeNull();
  } finally {
    if (originalLocal) Object.defineProperty(globalThis, 'localStorage', originalLocal); else Reflect.deleteProperty(globalThis, 'localStorage');
    if (originalSession) Object.defineProperty(globalThis, 'sessionStorage', originalSession); else Reflect.deleteProperty(globalThis, 'sessionStorage');
  }
});

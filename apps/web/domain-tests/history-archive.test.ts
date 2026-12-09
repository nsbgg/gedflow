import { expect, test } from 'bun:test';
import { compactHistoryArchive, expandHistoryArchive, mapHistoryArchiveDocuments, type ExpandedHistoryArchive } from '@gedflow/api/domain/history-archive';

const snapshot = (document: unknown) => ({ title: 'Family', document });
const archive = (document: unknown): ExpandedHistoryArchive => ({ version: 1, entries: [{
  revision: 1, actorName: 'Owner', source: 'web', operation: 'update_tree', targetRevision: null,
  createdAt: '2026-01-01T00:00:00.000Z', before: null, after: snapshot(document),
}] });

test('expanded legacy archives obey the same logical resource budget as compact archives', () => {
  const source = archive({ payload: 'A'.repeat(8 * 1024 * 1024) });
  source.entries = Array.from({ length: 130 }, (_, revision) => ({ ...source.entries[0]!, revision }));
  expect(() => expandHistoryArchive(source)).toThrow('invalid encoded data');
});

test('history beyond the V8 expanded string limit fits a compact portable archive and restores every revision', () => {
  const image = `data:image/png;base64,${'A'.repeat(1024 * 1024)}`;
  const document = { tree: { title: 'Family' }, people: [{ id: 'alice', photo: image }], images: [] };
  const source = archive(document);
  source.entries = Array.from({ length: 286 }, (_, revision) => ({ ...source.entries[0]!, revision, before: snapshot(document), after: snapshot(document) }));
  const compact = compactHistoryArchive(source);
  const file = JSON.stringify(compact);
  expect(file.length).toBeLessThan(2 * 1024 * 1024);
  expect(compact.strings).toEqual([image]);
  const restored = expandHistoryArchive(JSON.parse(file));
  expect(restored.entries).toHaveLength(286);
  expect(restored.entries.at(-1)!.revision).toBe(285);
  expect(restored.entries.at(-1)!.after.document).toEqual(document);
  expect(restored.entries[0]!.before?.document).toEqual(document);
  expect(restored.entries[0]!.createdAt).toEqual(new Date('2026-01-01T00:00:00.000Z'));
  expect(source.entries[0]!.after.document).toBe(document);
});

test('version one archives remain readable and document mapping rebuilds the compact string table', () => {
  const privateText = 'Private research '.repeat(100);
  const document = { tree: { title: 'Family', research: { notes: privateText } }, people: [{ id: 'alice' }] };
  const source = archive(document);
  expect(expandHistoryArchive(source).entries[0]!.after.document).toEqual(document);
  const compact = compactHistoryArchive(source);
  const mapped = mapHistoryArchiveDocuments(compact, raw => {
    const doc = raw as typeof document;
    return { ...doc, tree: { title: doc.tree.title } };
  });
  expect(mapped.version).toBe(2);
  expect(JSON.stringify(mapped)).not.toContain(privateText);
  expect(mapped).toHaveProperty('strings', []);
  expect(expandHistoryArchive(mapped).entries[0]!.after.document).toEqual({ tree: { title: 'Family' }, people: [{ id: 'alice' }] });
  expect(compact.strings).toEqual([privateText]);
});

test('repeated person records are stored once even when their fields are too short for the string dictionary', () => {
  const people = Array.from({ length: 1000 }, (_, index) => ({ id: `p${index}`, name: `Person ${index}`, note: 'Short repeated family details '.repeat(5), events: [{ type: 'BIRT', date: '1900' }] }));
  const source = archive({ people });
  source.entries = Array.from({ length: 286 }, (_, revision) => ({ ...source.entries[0]!, revision, before: snapshot({ people }), after: snapshot({ people: people.map(person => ({ ...person })) }) }));
  const file = JSON.stringify(compactHistoryArchive(source));
  expect(file.length).toBeLessThan(1024 * 1024);
  const restored = expandHistoryArchive(JSON.parse(file));
  expect((restored.entries.at(-1)!.after.document as { people: unknown[] }).people).toEqual(people);
});

test('compact archive rejects invalid references, tags, duplicate keys and excessive nesting before import', () => {
  const valid = compactHistoryArchive(archive({ value: true }));
  for (const document of [[3, -1], [3, 0], [3, .5], [0, {}], [1, null], [7, []], [0, true, false], [2, [['x', [0, 1]], ['x', [0, 2]]]]]) {
    const bad = { ...valid, entries: [{ ...valid.entries[0]!, after: { title: 'Family', document } }] };
    expect(() => expandHistoryArchive(bad)).toThrow('invalid encoded data');
  }
  let deep: unknown = [0, null]; for (let i = 0; i < 260; i++) deep = [1, [deep]];
  expect(() => expandHistoryArchive({ ...valid, entries: [{ ...valid.entries[0]!, after: { title: 'Family', document: deep } }] })).toThrow();
  expect(() => expandHistoryArchive({ ...valid, entries: [{ ...valid.entries[0]!, revision: -1 }] })).toThrow();
  const withObject = (objects: unknown[], root = objects.length - 1) => ({ ...valid, objects, entries: [{ ...valid.entries[0]!, after: { title: 'Family', document: [4, root] } }] });
  expect(() => expandHistoryArchive(withObject([[4, 0]]))).toThrow();
  expect(() => expandHistoryArchive(withObject([[4, 1], [1, []]], 0))).toThrow();
  const exponential: unknown[] = [[1, []]];
  for (let i = 1; i < 24; i++) exponential.push([1, [[4, i - 1], [4, i - 1]]]);
  expect(() => expandHistoryArchive(withObject(exponential))).toThrow();
  const repeated = compactHistoryArchive(archive({ text: 'A'.repeat(1024 * 1024) }));
  repeated.entries = Array.from({ length: 1100 }, (_, revision) => ({ ...repeated.entries[0]!, revision }));
  expect(() => expandHistoryArchive(repeated)).toThrow('invalid encoded data');
});

test('packed objects retain JSON keys without modifying object prototypes and reject source cycles', () => {
  const source = JSON.parse('{"__proto__":{"polluted":true},"constructor":"name","tuple":[0,"text"]}');
  const restored = expandHistoryArchive(compactHistoryArchive(archive(source))).entries[0]!.after.document as Record<string, unknown>;
  expect(Object.hasOwn(restored, '__proto__')).toBe(true);
  expect(Object.getPrototypeOf(restored)).toBe(Object.prototype);
  expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  expect(restored.tuple).toEqual([0, 'text']);
  const cyclic: Record<string, unknown> = {}; cyclic.self = cyclic;
  expect(() => compactHistoryArchive(archive(cyclic))).toThrow();
});

import { expect, test } from 'bun:test';
import { compactGuestHistory, expandGuestHistory } from '../src/storage/guest-history-codec';
import { compactHistoryArchive } from '@gedflow/api/domain/history-archive';
import type { GuestHistoryRecord } from '../src/storage/guest-tree';
import type { Data } from '../src/types/data';

const person: Data = [{ id: 'alice', data: { gender: 'F', name: 'Alice', notes: [] }, rels: { parents: [], spouses: [], children: [] } }];

test('guest history preserves snapshots, revision metadata, research and optional relationship definitions', () => {
  const entries: GuestHistoryRecord[] = [{
    revision: 7, operation: 'update_tree', createdAt: '2026-12-09T12:00:00.000Z',
    before: [], after: person,
    beforeRelationshipTypes: [], afterRelationshipTypes: [{ id: 'custom:adoption', label: 'Adoption', type: 'parent_child', pathStyle: { color: '#ffffff', lineStyle: 'dashed', width: 2 } }],
    beforeResearch: { notes: [], media: [] },
    afterResearch: { notes: [{ id: 'note', title: 'Family', text: 'Source text', personIds: ['alice'], sources: [] }],
      media: [{ id: 'photo', title: 'Family photo', src: 'data:image/png;base64,AAAA', personIds: ['alice'] }] },
  }, {
    revision: 8, operation: 'restore_revision', createdAt: '2026-12-09T12:01:00.000Z',
    before: person, after: [],
  }];
  const original = JSON.stringify(entries);
  const archive = compactGuestHistory(entries);
  expect(archive[0]!.version).toBe(2);
  expect(expandGuestHistory(JSON.parse(JSON.stringify(archive)))).toEqual(entries);
  expect(expandGuestHistory(archive[0])).toEqual(entries);
  expect(JSON.stringify(entries)).toBe(original);
  expect(Object.hasOwn(expandGuestHistory(archive)[1]!, 'beforeResearch')).toBe(false);
});

test('173 guest revisions with 401 people and repeated inline media stay compact without losing snapshots', () => {
  const image = `data:image/png;base64,${'A'.repeat(1024 * 1024)}`;
  const people: Data = Array.from({ length: 401 }, (_, index) => ({
    id: `person-${index}`, data: { gender: 'U', name: `Person ${index}`, ...(index === 0 ? { photo: image } : {}) },
    rels: { parents: [], spouses: [], children: [] },
  }));
  const entries: GuestHistoryRecord[] = Array.from({ length: 173 }, (_, index) => ({
    revision: index + 1, operation: 'update_tree', createdAt: '2026-12-09T12:00:00.000Z',
    before: people.map(item => ({ ...item, data: { ...item.data } })),
    after: people.map(item => ({ ...item, data: { ...item.data } })),
  }));
  const archive = compactGuestHistory(entries);
  expect(JSON.stringify(archive).length).toBeLessThan(3 * 1024 * 1024);
  expect(archive.every(chunk => chunk.strings.filter(value => value === image).length === 1)).toBe(true);
  const restored = expandGuestHistory(JSON.parse(JSON.stringify(archive)));
  expect(restored).toHaveLength(173);
  expect(restored.every(entry => entry.before.length === 401 && entry.after.length === 401)).toBe(true);
  expect(restored.at(-1)!.after[0]!.data.photo).toBe(image);
  expect(restored.at(-1)!.revision).toBe(173);
  expect(restored.at(-1)!.after[400]!.id).toBe('person-400');
});

test('empty guest history roundtrips and invalid snapshot wrappers are rejected', () => {
  expect(expandGuestHistory(compactGuestHistory([]))).toEqual([]);
  const invalid = compactHistoryArchive({ version: 1, entries: [{
    revision: 1, operation: 'update_tree', createdAt: '2026-12-09T12:00:00.000Z',
    actorName: 'Guest', source: 'web', targetRevision: null,
    before: null, after: { title: 'Guest history', document: { data: [] } },
  }] });
  expect(() => expandGuestHistory(invalid)).toThrow('invalid snapshot');
  const badDocument = { ...invalid, entries: invalid.entries.map(entry => ({
    ...entry, before: entry.after, after: { title: 'Guest history', document: [0, null] },
  })) };
  expect(() => expandGuestHistory(badDocument)).toThrow('invalid snapshot');
  expect(() => compactGuestHistory([{ revision: 1, operation: 'update_tree', createdAt: 'invalid', before: [], after: [] }])).toThrow();
});

test('guest history retains more than 5000 revisions in local storage', () => {
  const entries: GuestHistoryRecord[] = Array.from({ length: 5001 }, (_, index) => ({
    revision: index + 1, operation: 'update_tree', createdAt: '2026-12-09T12:00:00.000Z',
    before: person, after: person,
  }));
  const restored = expandGuestHistory(compactGuestHistory(entries));
  expect(restored).toHaveLength(5001);
  expect(restored[0]!.revision).toBe(1);
  expect(restored.at(-1)!.revision).toBe(5001);
});

test('local history splits repeated large snapshots instead of inheriting the total portable expansion budget', () => {
  const data: Data = [{ ...person[0]!, data: { ...person[0]!.data, photo: `data:image/png;base64,${'A'.repeat(8 * 1024 * 1024)}` } }];
  const entries: GuestHistoryRecord[] = Array.from({ length: 100 }, (_, index) => ({
    revision: index + 1, operation: 'update_tree', createdAt: '2026-12-09T12:00:00.000Z',
    before: data, after: data,
  }));
  const restored = expandGuestHistory(compactGuestHistory(entries));
  expect(restored).toHaveLength(100);
  expect(restored.at(-1)!.after[0]!.data.photo).toBe(data[0]!.data.photo);
});

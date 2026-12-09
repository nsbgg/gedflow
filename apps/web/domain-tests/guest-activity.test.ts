import { afterEach, expect, test } from 'bun:test';
import { saveGuestTree, loadGuestTree, touchGuestTree, deleteGuestTree, isGuestTreeActive, appendGuestHistory, updateGuestTreeData } from '../src/storage/guest-tree';
import { exportTreeHistoryArchive } from '../src/auth/tree-api';
import { expandHistoryArchive } from '@gedflow/api/domain/history-archive';

const originals = ['localStorage', 'sessionStorage'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
function storage() {
  const values = new Map<string, string>();
  return { values, getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); }, removeItem: (key: string) => { values.delete(key); } };
}
afterEach(() => { for (const [key, descriptor] of originals) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key); } });

test('guest activity refreshes retention without serializing the tree or history again', async () => {
  const local = storage(), session = storage();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: local });
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: session });
  await saveGuestTree([{ id: 'alice', data: { gender: 'F', name: 'Alice' }, rels: { parents: [], spouses: [], children: [] } }], 'alice', 1000);
  const saved = await loadGuestTree();
  let payloadWrites = 0;
  const originalSet = local.setItem;
  local.setItem = (key, value) => { if (value.includes('Alice')) payloadWrites++; originalSet(key, value); };
  await touchGuestTree(60_000);
  const active = await loadGuestTree();
  expect(active!.expiresAt).toBeGreaterThan(saved!.expiresAt);
  expect(active!.data).toEqual(saved!.data);
  expect(active!.history).toEqual(saved!.history);
  expect(payloadWrites).toBe(0);
  await deleteGuestTree();
  await touchGuestTree();
  expect(await loadGuestTree()).toBeNull();
});

test('activity retains legacy guest snapshots, expires on inactivity and never revives another session', async () => {
  const local = storage(), session = storage();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: local });
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: session });
  await saveGuestTree([], undefined, 60_000);
  // A legacy installation has a tree record without separate activity metadata.
  local.removeItem('gedflow-guest-activity');
  await touchGuestTree(120_000);
  const current = await loadGuestTree();
  expect(await isGuestTreeActive(current!.expiresAt - 1)).toBe(true);
  expect(await isGuestTreeActive(current!.expiresAt)).toBe(false);
  expect(await loadGuestTree()).toBeNull();
  await saveGuestTree([]);
  session.setItem('gedflow-guest-session', 'another-session');
  expect(await isGuestTreeActive()).toBe(false);
  expect(await loadGuestTree()).toBeNull();
});

test('imported guest history stays compact through edits and retains its snapshots', async () => {
  const local = storage(), session = storage();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: local });
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: session });
  const people = [{ id: 'alice', data: { gender: 'F' as const, name: 'Alice', photo: 'data:image/png;base64,' + 'A'.repeat(100_000) }, rels: { parents: [], spouses: [], children: [] } }];
  await saveGuestTree(people, 'alice');
  await appendGuestHistory(Array.from({ length: 50 }, (_, index) => ({ operation: 'imported', createdAt: new Date(1700000000000 + index * 1000).toISOString(), before: people, after: people })));
  expect(local.values.get('gedflow-guest-tree')!.length).toBeLessThan(500_000);
  const original = await loadGuestTree();
  expect(original!.history).toHaveLength(51);
  expect(original!.history!.at(-1)!.after[0]!.data.photo).toBe(people[0]!.data.photo);
  await touchGuestTree(120_000);
  await updateGuestTreeData(data => data.map(person => ({ ...person, data: { ...person.data, name: 'Renamed' } })));
  const updated = await loadGuestTree();
  expect(updated!.data[0]!.data.name).toBe('Renamed');
  expect(updated!.history).toHaveLength(52);
  expect(updated!.history!.at(-1)!.before[0]!.data.name).toBe('Alice');
  expect(updated!.history![1]!.after[0]!.data.name).toBe('Alice');
  expect(local.values.get('gedflow-guest-tree')!.length).toBeLessThan(500_000);
});

test('a guest retains all 5000 imported revisions alongside its initial save', async () => {
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage() });
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: storage() });
  await saveGuestTree([]);
  await appendGuestHistory(Array.from({ length: 5000 }, () => ({ operation: 'imported', createdAt: '2026-01-01T00:00:00.000Z', before: [], after: [] })));
  expect((await loadGuestTree())!.history).toHaveLength(5001);
  const exported = await exportTreeHistoryArchive('guest:current');
  const restored = expandHistoryArchive(JSON.parse(JSON.stringify(exported)));
  expect(restored.entries).toHaveLength(5001);
  expect(restored.entries.at(-1)!.operation).toBe('imported');
});

test('damaged stored history is reported and cannot be overwritten by a subsequent save', async () => {
  const local = storage();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: local });
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: storage() });
  await saveGuestTree([]);
  const key = 'gedflow-guest-tree';
  const record = JSON.parse(local.getItem(key)!);
  record.historyArchive = { version: 99 };
  local.setItem(key, JSON.stringify(record));
  const damaged = local.getItem(key);
  await expect(loadGuestTree()).rejects.toThrow();
  await expect(saveGuestTree([])).rejects.toThrow();
  expect(local.getItem(key)).toBe(damaged);
  expect(await isGuestTreeActive(record.expiresAt)).toBe(false);
  expect(await loadGuestTree()).toBeNull();
});

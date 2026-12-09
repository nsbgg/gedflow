import { appendGuestHistory, deleteGuestTree, getGuestSessionId, isGuestTreeActive, loadGuestTree, saveGuestTree, touchGuestTree, updateGuestTreeData } from '../src/storage/guest-tree';

/** Run in an isolated browser with no guest tree; uses native IndexedDB. */
export async function checkGuestStorage() {
  if (await loadGuestTree()) throw new Error('Guest storage checks require an empty isolated browser.');
  const people = [{ id: 'qa-guest-storage', data: { gender: 'F' as const, name: 'Storage QA', photo: 'data:image/png;base64,' + 'A'.repeat(100_000) }, rels: { parents: [], spouses: [], children: [] } }];
  const assert = (condition: unknown, message: string) => { if (!condition) throw new Error(message); };
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('gedflow-guest', 1);
    request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
  });
  const raw = () => new Promise<any>((resolve, reject) => {
    const request = db.transaction('trees').objectStore('trees').get('current');
    request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
  });
  try {
    await saveGuestTree(people, people[0]!.id, undefined, 'create_tree', 'Guest storage QA');
    await appendGuestHistory(Array.from({ length: 173 }, () => ({ operation: 'imported', createdAt: '2026-01-01T00:00:00.000Z', before: people, after: people })));
    const stored = await raw();
    assert(!stored.history && stored.historyArchive, 'Native IndexedDB must retain a compact history.');
    const storedBytes = new Blob([JSON.stringify(stored)]).size;
    assert(storedBytes < 600_000, 'Repeated media must not be duplicated across snapshots.');
    const timings: number[] = [];
    for (let index = 0; index < 10; index++) {
      const start = performance.now(); await touchGuestTree(); timings.push(performance.now() - start);
    }
    await Promise.all([touchGuestTree(), updateGuestTreeData(data => data.map(person => ({ ...person, data: { ...person.data, name: 'Edited QA' } })))]);
    const after = await loadGuestTree();
    assert(after?.data[0]?.data.name === 'Edited QA', 'Activity must not overwrite a concurrent edit.');
    assert(after?.history?.length === 175 && after.history[1]?.after[0]?.data.name === 'Storage QA', 'Every imported snapshot and the new edit must survive.');
    assert(await isGuestTreeActive(after!.expiresAt - 1), 'Activity must retain the current session.');
    assert(!await isGuestTreeActive(after!.expiresAt), 'Inactivity must expire the tree.');
    assert(await loadGuestTree() === null, 'Expiry must remove the stored payload.');
    // Older expanded records are still readable; their first activity refresh
    // creates only metadata, without altering the saved snapshot.
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction('trees', 'readwrite');
      transaction.objectStore('trees').delete('activity');
      transaction.objectStore('trees').put({ id: 'current', data: people, title: 'Guest storage QA', history: [], sessionId: getGuestSessionId(), lastActivity: Date.now(), expiresAt: Date.now() + 60_000 });
      transaction.oncomplete = () => resolve(); transaction.onerror = () => reject(transaction.error);
    });
    await touchGuestTree();
    assert((await loadGuestTree())?.data[0]?.id === people[0]!.id, 'Legacy activity migration must retain people.');
    await deleteGuestTree();
    await touchGuestTree();
    assert(!await isGuestTreeActive() && !await raw(), 'Deletion must not be undone by later activity.');
    return { passed: ['Compact native storage', 'Activity refresh', 'Concurrent edit', 'History retention', 'Expiry', 'Legacy activity migration', 'Deletion'], storedBytes, activityMs: timings.map(Math.round) };
  } finally {
    const record = await raw();
    if (record?.data?.[0]?.id === people[0]!.id) await deleteGuestTree();
    db.close();
  }
}

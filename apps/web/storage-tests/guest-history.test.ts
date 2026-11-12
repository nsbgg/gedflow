import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { Data } from "../src/types/data";
import { applyGuestHistory, getGuestHistory, listGuestHistory, previewGuestHistory } from "../src/storage/guest-history";
import { appendGuestHistory, deleteGuestTree, loadGuestTree, saveGuestTree, touchGuestTree } from "../src/storage/guest-tree";
import { removePersonFromTree } from "../src/utils/delete-person";
import { mergeImportedTree } from "../src/utils/merge-imported-tree";

function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() { return values.size; },
    clear() { values.clear(); },
    getItem(key) { return values.get(key) ?? null; },
    key(index) { return [...values.keys()][index] ?? null; },
    removeItem(key) { values.delete(key); },
    setItem(key, value) { values.set(key, value); },
  };
}

const originalLocalStorage = globalThis.localStorage;
const originalSessionStorage = globalThis.sessionStorage;

beforeEach(() => {
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: memoryStorage() });
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: memoryStorage() });
});
afterEach(async () => {
  await deleteGuestTree();
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: originalLocalStorage });
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: originalSessionStorage });
});

const person = (name: string): Data => [{ id: "p1", data: { name, gender: "U", notes: [] }, rels: { parents: [], spouses: [], children: [] } }];

describe("guest history", () => {
  test("an additional import preserves the title and can be undone as one change", async () => {
    const original = person('Original');
    await saveGuestTree(original, 'p1', undefined, 'update_tree', 'Original tree');
    const combined = mergeImportedTree(original, person('Additional'), 'second');
    await saveGuestTree(combined, 'p1');
    expect((await loadGuestTree())?.data).toHaveLength(2);
    expect((await loadGuestTree())?.title).toBe('Original tree');
    const history = await listGuestHistory();
    await applyGuestHistory(await previewGuestHistory(history.currentRevision, 'undo'));
    const restored = await loadGuestTree();
    expect(restored?.data).toEqual(original);
    expect(restored?.mainId).toBe('p1');
    expect(restored?.title).toBe('Original tree');
  });
  test("undo restores the last deleted person and a valid root, including an empty intermediate tree", async () => {
    await saveGuestTree(person("Original"), "p1");
    const removed = removePersonFromTree(person("Original"), "p1", "p1");
    await saveGuestTree(removed.data, removed.mainId, undefined, "delete_person");
    expect((await loadGuestTree())?.data).toEqual([]);
    const history = await listGuestHistory();
    expect(history.entries[0]!.operation).toBe("delete_person");
    await applyGuestHistory(await previewGuestHistory(history.currentRevision, "undo"));
    const restored = await loadGuestTree();
    expect(restored?.data[0]?.data.name).toBe("Original");
    expect(restored?.mainId).toBe("p1");
  });
  test("refreshing activity preserves the latest saved person and history", async () => {
    await saveGuestTree(person("Before"), "p1");
    await Promise.all([
      saveGuestTree(person("After"), "p1", undefined, "update_person"),
      touchGuestTree(),
    ]);
    const saved = await loadGuestTree();
    expect(saved?.data[0]?.data.name).toBe("After");
    expect(saved?.history?.at(-1)?.after[0]?.data.name).toBe("After");
    expect(saved?.history).toHaveLength(2);
  });

  test("preserves the imported tree title across later edits", async () => {
    await saveGuestTree(person("Harry Potter"), "p1", undefined, "update_tree", "Harry Potter Family Tree");
    await saveGuestTree(person("Harry Potter edited"), "p1", undefined, "update_person");
    expect((await loadGuestTree())?.title).toBe("Harry Potter Family Tree");
  });

  test("records edits, exposes differences, and restores an earlier revision", async () => {
    await saveGuestTree(person("Before"), "p1");
    await saveGuestTree(person("After"), "p1", undefined, "update_person");
    const list = await listGuestHistory();
    expect(list.currentRevision).toBe(2);
    expect(list.entries.map(entry => entry.operation)).toEqual(["update_person", "create_tree"]);
    expect((await getGuestHistory(2)).differences).toContainEqual(expect.objectContaining({ field: "data.name", before: "Before", after: "After" }));
    const preview = await previewGuestHistory(1, "restore");
    await applyGuestHistory(preview);
    expect((await loadGuestTree())?.data[0]?.data.name).toBe("Before");
    expect((await listGuestHistory()).currentRevision).toBe(3);
  });

  test("rejects stale previews and deletes history with guest data", async () => {
    await saveGuestTree(person("Before"), "p1");
    const preview = await previewGuestHistory(1, "undo");
    await saveGuestTree(person("After"), "p1", undefined, "update_person");
    expect(applyGuestHistory(preview)).rejects.toThrow("changed");
    await deleteGuestTree();
    expect((await listGuestHistory()).entries).toEqual([]);
  });

  test("appends imported snapshots after the current guest revisions", async () => {
    await saveGuestTree(person("Imported current"), "p1");
    await appendGuestHistory([{
      operation: "update_person",
      createdAt: "2026-11-04T12:00:00.000Z",
      before: person("Imported before"),
      after: person("Imported after"),
    }]);

    const history = await listGuestHistory();
    expect(history.currentRevision).toBe(2);
    expect(history.entries[0]?.operation).toBe("update_person");
    expect((await getGuestHistory(2)).differences).toContainEqual(expect.objectContaining({
      field: "data.name", before: "Imported before", after: "Imported after",
    }));
  });
});

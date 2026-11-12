import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { Data } from "../src/types/data";
import { applyGuestHistory, getGuestHistory, listGuestHistory, previewGuestHistory } from "../src/storage/guest-history";
import { appendGuestHistory, deleteGuestTree, loadGuestTree, saveGuestTree } from "../src/storage/guest-tree";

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

import { describe, expect, test } from "bun:test";
import { diffTreeStates, undoTreeChange, type TreeState } from "@gedflow/api/services/tree-history-diff";

const initial = (): TreeState => ({ title: "Tree", document: { format: "gedflow", version: 2, tree: { title: "Tree" },
  people: [{ id: "p", gender: "U", names: [{ type: "birth", value: "Name" }], notes: [], events: [], residences: [], media: [], rawData: {} }], relationships: [], images: [] } });

describe("history three-way undo", () => {
  test("keeps unrelated later edits on the same person and does not mutate snapshots", () => {
    const before = initial(), after = structuredClone(before);
    after.document.people[0]!.notes = ["Earlier note"];
    const current = structuredClone(after);
    current.document.people[0]!.gender = "F";
    const undone = undoTreeChange(before, after, current);
    expect(undone.document.people[0]!.notes).toEqual([]);
    expect(undone.document.people[0]!.gender).toBe("F");
    expect(current.document.people[0]!.notes).toEqual(["Earlier note"]);
    expect(after.document.people[0]!.notes).toEqual(["Earlier note"]);
  });
  test("merges nested raw data independently, as used by web person edits", () => {
    const before = initial();
    before.document.people[0]!.rawData = { label: "Name", notes: [] };
    const after = structuredClone(before);
    after.document.people[0]!.names[0]!.value = "Renamed";
    after.document.people[0]!.rawData.label = "Renamed";
    const current = structuredClone(after);
    current.document.people[0]!.rawData.notes = ["Later note"];
    current.document.people[0]!.notes = ["Later note"];
    const undone = undoTreeChange(before, after, current);
    expect(undone.document.people[0]!.rawData).toEqual({ label: "Name", notes: ["Later note"] });
    expect(undone.document.people[0]!.notes).toEqual(["Later note"]);
  });
  test("rejects later edits to the exact field instead of silently replacing them", () => {
    const before = initial(), after = structuredClone(before), current = structuredClone(before);
    after.document.people[0]!.notes = ["Earlier note"];
    current.document.people[0]!.notes = ["Later note"];
    expect(() => undoTreeChange(before, after, current)).toThrow("edited later");
  });
  test("restores deleted entities and optional fields while keeping later entities", () => {
    const before = initial();
    before.document.people[0]!.isLiving = true;
    const after = structuredClone(before);
    delete after.document.people[0]!.isLiving;
    const current = structuredClone(after);
    current.document.people.push({ ...structuredClone(current.document.people[0]!), id: "later" });
    expect(undoTreeChange(before, after, current).document.people[0]!.isLiving).toBe(true);
    const deleted = structuredClone(before); deleted.document.people = [];
    expect(undoTreeChange(before, deleted, deleted).document.people).toEqual(before.document.people);
    expect(undoTreeChange(before, after, current).document.people).toHaveLength(2);
  });
  test("ignores entity ordering and object property ordering", () => {
    const before = initial();
    before.document.people.push({ ...structuredClone(before.document.people[0]!), id: "second" });
    const after = structuredClone(before);
    after.document.people.reverse();
    expect(diffTreeStates(before, after)).toEqual([]);
  });
  test("includes both named partners when a relationship is removed", () => {
    const before = initial();
    before.document.people[0]!.names[0]!.value = "Anna Sample";
    before.document.people.push({ ...structuredClone(before.document.people[0]!), id: "b", names: [{ type: "birth", value: "Ole Kühn" }] });
    before.document.relationships.push({ id: "partner:a,b", type: "partner", personIds: ["p", "b"], childIds: [], events: [], source: "inferred" });
    const after = structuredClone(before);
    after.document.relationships = [];

    expect(diffTreeStates(before, after)).toContainEqual(expect.objectContaining({
      entity: "relationships",
      label: "partner",
      field: "*",
      relatedPeople: ["Anna Sample", "Ole Kühn"],
    }));
  });
});

import { describe, expect, test } from "bun:test";
import type { Data, GenealogyRelation } from "../src/types/data";
import { removePersonFromTree } from "../src/utils/delete-person";
import { createGedflowJson, parseGedflowJson } from "../src/utils/gedflow-json";
import { toObservableFamilyModel } from "../src/layout/observable-family";

const person = (id: string, parents: string[] = [], children: string[] = [], spouses: string[] = []) => ({
  id, data: { name: id, gender: "U" as const }, rels: { parents, children, spouses },
});
const singleParentFamily = (): Data => {
  const relation: GenealogyRelation = { type: "parent-child", personIds: ["parent", "child-a", "child-b"], familyId: "F1", source: "gedcom" };
  return [person("parent", [], ["child-a", "child-b"]), person("child-a", ["parent"]), person("child-b", ["parent"])].map(item => ({
    ...item, data: { ...item.data, relations: [relation], relationships: [{ personId: item.id === "parent" ? "child-a" : "parent", type: item.id === "parent" ? "child" : "parent" }] },
  }));
};

describe("delete person", () => {
  test("removes a bridge without turning the remaining siblings into partners", () => {
    const before = singleParentFamily();
    const snapshot = structuredClone(before);
    const result = removePersonFromTree(before, "parent", "parent");
    expect(result.data.map(item => item.id)).toEqual(["child-a", "child-b"]);
    expect(result.mainId).toBe("child-a");
    expect(result.data.every(item => !item.rels.parents.length && !item.rels.spouses.length && !item.rels.children.length)).toBe(true);
    expect(result.data.every(item => !item.data.relations.length && !item.data.relationships.length)).toBe(true);
    expect(toObservableFamilyModel(result.data).families).toEqual([]);
    const restored = parseGedflowJson(createGedflowJson(result.data));
    expect(toObservableFamilyModel(restored).families).toEqual([]);
    expect(before).toEqual(snapshot);
  });
  test("keeps surviving family links, metadata and the existing root", () => {
    const before = singleParentFamily();
    const { data, mainId } = removePersonFromTree(before, "child-a", "parent");
    expect(mainId).toBe("parent");
    expect(data[0]!.rels.children).toEqual(["child-b"]);
    expect(data[1]!.rels.parents).toEqual(["parent"]);
    expect(data[0]!.data.relations[0]).toMatchObject({ familyId: "F1", personIds: ["parent", "child-b"] });
    expect(toObservableFamilyModel(data).families).toEqual([expect.objectContaining({ spouses: ["parent"], children: ["child-b"] })]);
  });
  test("removes a partner, all owned images, and leaves unrelated people unchanged", () => {
    const before: Data = [person("a", [], [], ["b"]), { ...person("b", [], [], ["a"]), data: { gender: "NB", images: [{ id: "portrait", src: "test:image" }] } }, person("unrelated")];
    before[0]!.data.relations = [{ type: "partner", personIds: ["a", "b"] }];
    const result = removePersonFromTree(before, "b", "a");
    expect(result.data[0]!.rels.spouses).toEqual([]);
    expect(result.data[0]!.data.relations).toEqual([]);
    expect(result.data[1]).toEqual(before[2]);
    const document = createGedflowJson(result.data);
    expect(document.people.map(item => item.id)).not.toContain("b");
    expect(document.images).toEqual([]);
    expect(document.relationships).toEqual([]);
  });
  test("deleting the last person produces a valid empty saved document", () => {
    const result = removePersonFromTree([person("last")], "last", "last");
    expect(result).toEqual({ data: [], mainId: "" });
    expect(parseGedflowJson(createGedflowJson(result.data))).toEqual([]);
  });
  test("rejects stale deletions without modifying data", () => {
    const before = [person("a")];
    expect(() => removePersonFromTree(before, "missing", "a")).toThrow("no longer");
    expect(before).toHaveLength(1);
  });
});

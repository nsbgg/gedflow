import { describe, expect, test } from "bun:test"
import type { Data } from "../src/types/data"
import { toObservableFamilyModel } from "../src/layout/observable-family"
import { normalizeChartData, reconcileRemovedParentFamilyMetadata } from "../src/utils/chart-data"

describe("Observable family conversion after relationship edits", () => {
  for (const removedParent of ["a", "b"]) {
    test(`merges the split family when parent ${removedParent} is added again`, () => {
      const childRelation = { type: "parent-child", personIds: ["a", "b", "child", "sibling"], familyId: "F1", source: "gedcom" };
      const partnerRelation = { type: "partner", personIds: ["a", "b"], familyId: "F1", source: "gedcom" };
      const before: Data = [
        ...["a", "b"].map(id => ({ id, data: { gender: "U" as const, relations: [partnerRelation, childRelation] }, rels: { parents: [], spouses: [id === "a" ? "b" : "a"], children: ["child", "sibling"] } })),
        ...["child", "sibling"].map(id => ({ id, data: { gender: "U" as const, relations: [childRelation] }, rels: { parents: ["a", "b"], spouses: [], children: [] } })),
      ];
      let current = before;
      for (let cycle = 0; cycle < 2; cycle++) {
        const removed = normalizeChartData(current.map(person => person.id === "child"
          ? { ...person, rels: { ...person.rels, parents: person.rels.parents.filter(id => id !== removedParent) } }
          : person.id === removedParent ? { ...person, rels: { ...person.rels, children: person.rels.children.filter(id => id !== "child") } } : person));
        const split = reconcileRemovedParentFamilyMetadata(current, removed, "child", removedParent);
        expect(toObservableFamilyModel(split).families.find(f => f.children.includes("child"))?.spouses).toEqual([removedParent === "a" ? "b" : "a"]);
        current = normalizeChartData(split.map(person => person.id === "child"
          ? { ...person, rels: { ...person.rels, parents: [...person.rels.parents, removedParent] } }
          : person.id === removedParent ? { ...person, rels: { ...person.rels, children: [...person.rels.children, "child"] } } : person));
        const model = toObservableFamilyModel(current);
        const childFamilies = model.families.filter(f => f.children.includes("child"));
        expect(childFamilies).toHaveLength(1);
        expect(childFamilies[0].id).toBe("F1");
        expect([...childFamilies[0].spouses].sort()).toEqual(["a", "b"]);
        expect(childFamilies[0].children).toContain("sibling");
      }
    });
  }

  test("preserves imported family grouping and splits only the edited parent-child link", () => {
    const sharedParentChildRelation = {
      type: "parent-child",
      personIds: ["parent-a", "parent-b", "child"],
      familyId: "@F1@",
      source: "gedcom" as const,
    }
    const before: Data = [
      {
        id: "parent-a",
        data: { gender: "F", relations: [
          { type: "partner", personIds: ["parent-a", "parent-b"], familyId: "@F1@", source: "gedcom" },
          sharedParentChildRelation,
        ] },
        rels: { parents: [], spouses: ["parent-b"], children: ["child"] },
      },
      {
        id: "parent-b",
        data: { gender: "M", relations: [
          { type: "partner", personIds: ["parent-a", "parent-b"], familyId: "@F1@", source: "gedcom" },
          sharedParentChildRelation,
        ] },
        rels: { parents: [], spouses: ["parent-a"], children: ["child"] },
      },
      {
        id: "child",
        data: { gender: "U", relations: [sharedParentChildRelation] },
        rels: { parents: ["parent-a", "parent-b"], spouses: [], children: [] },
      },
    ]

    const importedModel = toObservableFamilyModel(before)
    expect(importedModel.families).toHaveLength(1)
    expect(importedModel.families[0]).toMatchObject({ spouses: ["parent-a", "parent-b"], children: ["child"] })

    const after = normalizeChartData(before.map(person => person.id === "child"
      ? { ...person, rels: { ...person.rels, parents: ["parent-a"] } }
      : person.id === "parent-b"
        ? { ...person, rels: { ...person.rels, children: [] } }
        : person))
    const editedData = reconcileRemovedParentFamilyMetadata(before, after, "child", "parent-b")
    const editedModel = toObservableFamilyModel(editedData)
    const childFamily = editedModel.families.find(family => family.children.includes("child"))
    const partnerFamily = editedModel.families.find(family => family.spouses.includes("parent-a") && family.spouses.includes("parent-b"))

    expect(childFamily?.spouses).toEqual(["parent-a"])
    expect(childFamily?.children).toContain("child")
    // Removing the parent-child connection does not delete the separate couple relationship.
    expect(partnerFamily?.spouses).toEqual(["parent-a", "parent-b"])
    expect(partnerFamily?.children).not.toContain("child")
    expect(editedData.find(person => person.id === "parent-b")?.data.relations)
      .not.toContain(sharedParentChildRelation)
  })
})

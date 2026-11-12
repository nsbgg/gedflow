import { describe, expect, test } from "bun:test"
import type { Data } from "../src/types/data"
import { toObservableFamilyModel } from "../src/layout/observable-family"
import { normalizeChartData, reconcileRemovedParentFamilyMetadata } from "../src/utils/chart-data"

describe("Observable family conversion after relationship edits", () => {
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

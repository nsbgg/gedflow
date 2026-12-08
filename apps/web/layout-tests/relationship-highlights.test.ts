import { describe, expect, test } from "bun:test"
import {
  getRelationshipHighlightTier,
  getSecondaryBusChildIds,
  getSecondaryRelatedPersonIds,
  shouldHighlightWholeSecondaryBus,
  getRelationshipHighlightAppearance,
  findRelationshipBusBranch,
} from "../src/renderers/relationship-highlights"
import type { Data } from "../src/types/data"

test('highlighting retains every line pattern and thickens custom paths proportionally', () => {
  for (const [pattern, expected] of [['8 8', '16 16'], ['0 10', '0 20'], ['24 10', '48 20'], ['16 10 0 10', '32 20 0 20'], ['16 10 0 10 0 10', '32 20 0 20 0 20']] as const) {
    expect(getRelationshipHighlightAppearance({ width: 2, dash: pattern, cap: 'round' }, 'direct')).toEqual({ width: 4, dash: expected, cap: 'round' });
  }
  expect(getRelationshipHighlightAppearance({ width: 6, dash: '24 10', cap: 'round' }, 'direct')).toEqual({ width: 8, dash: '32 13.333', cap: 'round' });
  expect(getRelationshipHighlightAppearance({ width: 1, dash: '2 4', cap: 'butt' }, 'direct')).toEqual({ width: 4, dash: '8 16', cap: 'butt' });
  expect(getRelationshipHighlightAppearance({ width: 2, dash: '8 8', cap: 'round' }, 'secondary')).toEqual({ width: 3.5, dash: '14 14', cap: 'round' });
  expect(getRelationshipHighlightAppearance({ width: 6, dash: null, cap: 'round' }, 'none')).toEqual({ width: 6, dash: null, cap: 'round' });
});

test('older cached buses inherit only their own child branch design', () => {
  const biological = { id: 'biological:child:c', kind: 'child' };
  const adoptive = { id: 'adoptive:child:c', kind: 'child' };
  expect(findRelationshipBusBranch({ id: 'adoptive:bus:2', kind: 'bus' }, [biological, adoptive], 'c')).toBe(adoptive);
  const unusualId = { id: 'adoptive:child:x:child:y', kind: 'child' };
  expect(findRelationshipBusBranch({ id: 'adoptive:bus:2', kind: 'bus' }, [biological, unusualId], 'x:child:y')).toBe(unusualId);
});

const person = (id: string, parents: string[] = [], spouses: string[] = [], children: string[] = []) => ({
  id,
  data: { gender: "U" as const },
  rels: { parents, spouses, children },
})

describe("relationship highlight tiers", () => {
  const data: Data = [
    person("root", ["mother", "father"], ["partner"], ["child"]),
    person("mother", ["grandmother", "grandfather"], [], ["root", "sibling"]),
    person("father", [], [], ["root", "sibling"]),
    person("grandmother"), person("grandfather"),
    person("partner", [], ["root"], ["child"]),
    person("child", ["root", "partner"]),
    person("sibling", ["mother", "father"]),
    person("unrelated"),
  ]

  const secondaryIds = getSecondaryRelatedPersonIds({ data: [], data_stash: data, graph_links: [] }, "root")

  test("includes direct relatives and siblings, but not unrelated people", () => {
    expect([...secondaryIds].sort()).toEqual(["child", "father", "mother", "partner", "sibling"].sort())
    expect(secondaryIds.has("root")).toBe(false)
    expect(secondaryIds.has("unrelated")).toBe(false)
  })

  test("classifies a selected person's paths as direct and adjacent people's paths as secondary", () => {
    expect(getRelationshipHighlightTier({ person_ids: ["root", "mother"] }, "root", secondaryIds)).toBe("direct")
    expect(getRelationshipHighlightTier({ person_ids: ["mother", "grandmother"] }, "root", secondaryIds)).toBe("secondary")
    expect(getRelationshipHighlightTier({ person_ids: ["unrelated"] }, "root", secondaryIds)).toBe("none")
    expect(getRelationshipHighlightTier({ person_ids: ["root"] }, null, secondaryIds)).toBe("none")
  })

  test("limits a selected child's shared parent bus to the secondary sibling segments", () => {
    const bus = {
      kind: "bus",
      person_ids: ["mother", "father", "root", "sibling"],
      highlight_paths: { root: "M0,0L10,0", sibling: "M0,0L20,0" },
    }
    expect(shouldHighlightWholeSecondaryBus(bus, "root", secondaryIds)).toBe(false)
    expect(getSecondaryBusChildIds(bus, "root", secondaryIds)).toEqual(["sibling"])
  })

  test("keeps a secondary child's path to its parents segment-specific", () => {
    const bus = {
      kind: "bus",
      person_ids: ["grandmother", "grandfather", "mother"],
      highlight_paths: { mother: "M0,0L10,0", aunt: "M0,0L20,0" },
    }
    expect(shouldHighlightWholeSecondaryBus(bus, "root", secondaryIds)).toBe(false)
    expect(getSecondaryBusChildIds(bus, "root", secondaryIds)).toEqual(["mother"])
  })

  test("highlights a secondary relative's complete child bus when they are a parent", () => {
    const bus = {
      kind: "bus",
      person_ids: ["partner", "other-parent", "child", "step-child"],
      highlight_paths: { child: "M0,0L10,0", "step-child": "M0,0L20,0" },
    }
    expect(shouldHighlightWholeSecondaryBus(bus, "root", secondaryIds)).toBe(true)
    expect(getSecondaryBusChildIds(bus, "root", secondaryIds)).toEqual([])
  })
})

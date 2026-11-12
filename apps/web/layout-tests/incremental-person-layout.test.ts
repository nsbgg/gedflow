import { describe, expect, test } from "bun:test";
import { calculateIncrementalPersonLayout } from "../src/layout/incremental-person-layout";
import { addManualPerson, createManualPerson } from "../src/utils/create-person";
import { emptyPersonDraft } from "../src/utils/person-draft";
import type { Data } from "../src/types/data";
import type { LayoutTreeDto } from "../src/layout/layout-protocol";
import { findCardPathCollisions } from "../src/layout/family-graph-engine/route-optimization.mjs";

const tree = (data: Data): LayoutTreeDto => ({ main_id: data[0]!.id, show_all_people: true, is_horizontal: false,
  nodes: data.map((person, index) => ({ personId: person.id, x: 200 + index % 20 * 212, y: 150 + Math.floor(index / 20) * 100, depth: 0 })),
  links: [], dim: { width: 4600, height: 2400, x_off: 0, y_off: 0 }, debug_crossings: [], debug_family_junctions: [] });

describe("incremental person layout", () => {
  test("falls back for an incomplete layout or unrelated existing relationship changes", () => {
    const before = [createManualPerson("First", "U"), createManualPerson("Second", "U")];
    const { data } = addManualPerson(before, { ...emptyPersonDraft(), name: "New" });
    const previous = tree(before);
    expect(calculateIncrementalPersonLayout(before, data, { ...previous, nodes: previous.nodes.slice(0, 1) })).toBeNull();
    expect(calculateIncrementalPersonLayout(before, data, { ...previous, show_all_people: false })).toBeNull();
    const unrelatedEdit = data.map(person => ({ ...person, rels: { ...person.rels, spouses: person.id === before[0]!.id ? [before[1]!.id] : person.rels.spouses } }));
    expect(calculateIncrementalPersonLayout(before, unrelatedEdit, previous)).toBeNull();
  });
  test("adds an independent person to 401 people without recalculating existing positions", () => {
    const before = Array.from({ length: 401 }, (_, index) => createManualPerson(`Example ${index}`, "U"));
    const previous = tree(before);
    const { data } = addManualPerson(before, { ...emptyPersonDraft(), name: "New example" });
    const started = performance.now();
    const result = calculateIncrementalPersonLayout(before, data, previous);
    expect(result).not.toBeNull();
    expect(performance.now() - started).toBeLessThan(1000);
    expect(result!.tree.nodes).toHaveLength(402);
    expect(result!.tree.nodes.slice(0, 401)).toEqual(previous.nodes);
    expect(result!.tree.links).toEqual(previous.links);
    expect(result!.tree.main_id).toBe(previous.main_id);
  });
  for (const type of ["spouse", "parent", "child"] as const) {
    test(`routes a new ${type} without moving the selected person`, () => {
      const selected = createManualPerson("Selected example", "U");
      const before = [selected];
      const previous = tree(before);
      const { data, person } = addManualPerson(before, { ...emptyPersonDraft(), name: "New example" }, { personId: selected.id, type });
      const result = calculateIncrementalPersonLayout(before, data, previous);
      expect(result).not.toBeNull();
      expect(result!.tree.nodes.find(node => node.personId === selected.id)).toEqual(previous.nodes[0]);
      expect(result!.tree.nodes.some(node => node.personId === person.id)).toBe(true);
      expect(result!.tree.links.length).toBeGreaterThan(0);
      expect(findCardPathCollisions(result!.tree.links.map(link => ({ points: link.d, person_ids: link.person_ids })),
        result!.tree.nodes.map(node => ({ id: node.personId, x: node.x, y: node.y })), 164, 54)).toHaveLength(0);
    });
  }
});

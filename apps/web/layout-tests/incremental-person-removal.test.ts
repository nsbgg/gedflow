import { expect, test } from "bun:test";
import calculateTree from "../src/layout/calculate-tree";
import { serializeLayoutTree } from "../src/layout/layout-protocol";
import { calculateIncrementalPersonRemoval } from "../src/layout/incremental-person-removal";
import { removePersonFromTree } from "../src/utils/delete-person";
import { parseGedcom } from "../src/utils/gedcom";
import { readFileSync } from "node:fs";

test("removing a person preserves disconnected components and never retains their paths", () => {
  const before = parseGedcom(readFileSync(new URL("../../basic.ged", import.meta.url), "utf8"));
  const root = before[0]!;
  const layout = calculateTree(before, { main_id: root.id, show_all_people: true, layout_mode: "fast", ancestry_depth: 30, progeny_depth: 30 });
  const previous = serializeLayoutTree(layout, layout.graph_links || [], before);
  const removed = removePersonFromTree(before, root.id, root.id);
  const result = calculateIncrementalPersonRemoval(before, removed.data, previous, removed.mainId);
  expect(result).not.toBeNull();
  expect(result!.tree.main_id).toBe(removed.mainId);
  expect(result!.tree.nodes.map(node => node.personId).sort()).toEqual(removed.data.map(person => person.id).sort());
  expect(result!.tree.links.every(link => !link.person_ids?.includes(root.id))).toBe(true);
});

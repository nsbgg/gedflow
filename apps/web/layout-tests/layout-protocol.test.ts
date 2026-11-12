import { describe, expect, test } from "bun:test";
import { hydrateLayoutTree, isCompatibleLayoutTree, serializeLayoutTree } from "../src/layout/layout-protocol";
import type { Tree } from "../src/layout/calculate-tree";
import type { TreeDatum } from "../src/types/treeData";
import type { Link } from "../src/layout/create-links";

describe("server layout transport", () => {
  test("round-trips positioned people, relationships and routed links", () => {
    const parent: TreeDatum = { data: { id: "parent", data: { gender: "F", label: "Parent" }, rels: { parents: [], spouses: [], children: ["child"] } }, x: 20, y: 10, depth: 0, tid: "parent" };
    const child: TreeDatum = { data: { id: "child", data: { gender: "M", label: "Child" }, rels: { parents: ["parent"], spouses: [], children: [] } }, x: 20, y: 90, depth: 1, tid: "child", parents: [parent] };
    parent.children = [child];
    const routed: Link = {
      id: "family-child", d: [[20, 10], [20, 50], [20, 90]], _d: () => [[20, 10], [20, 50], [20, 90]],
      curve: false, depth: 1, is_ancestry: false, source: parent, target: child,
      kind: "child", person_ids: ["parent", "child"],
    };
    const tree: Tree = {
      data: [parent, child], data_stash: [parent.data, child.data],
      dim: { width: 100, height: 120, x_off: 0, y_off: 0 }, main_id: "parent",
      is_horizontal: false, show_all_people: true, graph_links: [routed], debug_crossings: [[12, 14]], debug_family_junctions: [[20, 50]],
    };

    const decoded = JSON.parse(JSON.stringify(serializeLayoutTree(tree, [routed], tree.data_stash)));
    expect(isCompatibleLayoutTree(decoded, tree.data_stash)).toBe(true);
    const hydrated = hydrateLayoutTree(decoded, tree.data.map(node => node.data));

    expect(hydrated.data[0]?.x).toBe(20);
    expect(hydrated.data[0]?.children?.[0]).toBe(hydrated.data[1]);
    expect(hydrated.data[1]?.parents?.[0]).toBe(hydrated.data[0]);
    expect(hydrated.graph_links?.[0]?.d).toEqual(routed.d);
    expect(hydrated.graph_links?.[0]?.source).toBe(hydrated.data[0]);
    expect(hydrated.graph_links?.[0]?.target).toBe(hydrated.data[1]);
    expect(hydrated.graph_links?.[0]?._d()).toEqual(routed.d);
    expect(hydrated.debug_crossings).toEqual([[12, 14]]);
    expect(hydrated.debug_family_junctions).toEqual([[20, 50]]);
    expect(isCompatibleLayoutTree({ ...decoded, links: [{ ...decoded.links[0], emptyPath: [["bad", 1]] }] }, tree.data_stash)).toBe(false);
  });
});

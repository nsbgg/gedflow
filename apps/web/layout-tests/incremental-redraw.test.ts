import { describe, expect, test } from "bun:test"
import type { Data } from "../src/types/data"
import { determineRedrawScope } from "../src/layout/incremental-redraw"

const person = (id: string, parents: string[] = [], spouses: string[] = [], children: string[] = []) => ({
  id, data: { gender: "U" as const }, rels: { parents, spouses, children },
})

describe("incremental redraw scope", () => {
  test("includes distant moved nodes and rerouted paths from hydrated backend trees", () => {
    const before: Data = [person("a", [], [], ["b"]), person("b", ["a"]), person("c"), person("d")];
    const after: Data = [person("a"), person("b"), person("c"), person("d")];
    const previous = {
      data: before.map(data => ({ data, x: 0, y: 0 })),
      graph_links: [{ id: "distant", person_ids: ["c", "d"], d: [[0, 0], [10, 10]] }],
    };
    const next = {
      data: after.map(data => ({ data, x: data.id === "c" ? 200 : 0, y: 0 })),
      graph_links: [{ id: "distant", person_ids: ["c", "d"], d: [[200, 0], [10, 10]] }],
    };
    const scope = determineRedrawScope(before, after, previous, next);
    expect(scope.personIds).toContain("c");
    expect(scope.personIds).toContain("d");
  });

  test("keeps a relation edit within its family when that covers every changed node and path", () => {
    const before: Data = [
      person("a", [], ["b"], ["c"]), person("b", [], ["a"], ["c"]), person("c", ["a", "b"]),
      person("d"),
    ]
    const after: Data = [
      person("a", [], ["b"], ["c"]), person("b", [], ["a"], []), person("c", ["a"]),
      person("d"),
    ]
    const previous = { observable_layout: {
      nodes: [{ id: "a", x: 0, y: 0 }, { id: "b", x: 200, y: 0 }, { id: "c", x: 0, y: 150 }, { id: "d", x: 400, y: 150 }],
      paths: [{ family: "f1", kind: "child", child: "c", d: "M0,20L0,130", person_ids: ["a", "b", "c"] }],
    } }
    const next = { observable_layout: {
      nodes: [{ id: "a", x: 0, y: 0 }, { id: "b", x: 200, y: 0 }, { id: "c", x: 0, y: 150 }, { id: "d", x: 400, y: 150 }],
      paths: [{ family: "f1-edited", kind: "child", child: "c", d: "M0,20L0,130", person_ids: ["a", "c"] }],
    } }

    const scope = determineRedrawScope(before, after, previous, next)
    expect(scope.tier).toBe("family")
    expect(scope.personIds).toEqual(new Set(["a", "b", "c"]))
  })

  test("expands to neighboring family blocks when a moved person lies outside the edited block", () => {
    const before: Data = [
      person("a", [], [], ["b"]), person("b", ["a"], [], ["c"]), person("c", ["b"], [], ["d"]), person("d", ["c"]),
    ]
    const after: Data = [
      person("a", [], [], []), person("b", [], [], ["c"]), person("c", ["b"], [], ["d"]), person("d", ["c"]),
    ]
    const previous = { observable_layout: {
      nodes: [{ id: "a", x: 0, y: 0 }, { id: "b", x: 0, y: 150 }, { id: "c", x: 0, y: 300 }, { id: "d", x: 0, y: 450 }],
      paths: [],
    } }
    const next = { observable_layout: {
      nodes: [{ id: "a", x: 0, y: 0 }, { id: "b", x: 200, y: 150 }, { id: "c", x: 200, y: 300 }, { id: "d", x: 200, y: 450 }],
      paths: [],
    } }

    const scope = determineRedrawScope(before, after, previous, next)
    expect(scope.tier).toBe("neighbors")
    expect(scope.personIds).toContain("d")
  })
})
